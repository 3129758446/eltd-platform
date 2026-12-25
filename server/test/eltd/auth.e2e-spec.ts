import './load-test-env';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import mysql from 'mysql2/promise';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ELTD_AUTH_CONFIG } from '../../src/auth/auth.config';
import { hashPassword } from '../../src/auth/password';
import { createEltdDataSource } from '../../src/database/config';
import { EltdModule } from '../../src/eltd.module';

const origin = 'http://127.0.0.1:5174';
const password = 'fixture-password-2026';
const schema = `eltd_platform_db_test_${randomUUID().replaceAll('-', '')}`;
const mysqlConfig = {
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
};
const authPath = '/api/v1/auth';

describe('ELTD M1.1 authentication with MySQL', () => {
  let app: INestApplication | undefined;
  let db: DataSource;
  let owner: mysql.Connection | undefined;
  const userId = randomUUID();
  const employeeId = randomUUID();
  const otherId = randomUUID();

  beforeAll(async () => {
    owner = await mysql.createConnection(mysqlConfig);
    await owner.query(`CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4`);
    db = createEltdDataSource({
      ELTD_MYSQL_HOST: mysqlConfig.host, ELTD_MYSQL_PORT: String(mysqlConfig.port),
      ELTD_MYSQL_USER: mysqlConfig.user, ELTD_MYSQL_PASSWORD: mysqlConfig.password,
      ELTD_MYSQL_DATABASE: schema,
    });
    await db.initialize();
    await db.runMigrations();
    const roleId = randomUUID();
    await db.query('INSERT INTO users (id, username, password_hash, display_name) VALUES (?,?,?,?)',
      [userId, 'fixture', await hashPassword(password), '测试人员']);
    await db.query('INSERT INTO users (id, username, password_hash, display_name) VALUES (?,?,?,?)',
      [otherId, 'separate-account', await hashPassword(password), '其他账号']);
    const department = randomUUID(), position = randomUUID();
    await db.query("INSERT INTO departments (id,name) VALUES (?,'认证测试部门')", [department]);
    await db.query("INSERT INTO positions (id,code,name) VALUES (?,'AUTH','认证测试岗位')", [position]);
    await db.query('INSERT INTO employees (id,employee_no,display_name,dept_id,position_id,user_id) VALUES ?',
      [[[employeeId, 'AUTH-001', '测试人员', department, position, userId],
        [randomUUID(), 'AUTH-002', '其他人员', department, position, otherId]]]);
    await db.query('INSERT INTO roles (id, code, name) VALUES (?,?,?)', [roleId, 'auth-fixture', '认证测试角色']);
    const grantId = randomUUID();
    await db.query('INSERT INTO user_roles (id, user_id, role_id) VALUES ?',
      [[[grantId, userId, roleId], [randomUUID(), otherId, roleId]]]);
    // 只有第一个账号领到有效范围，第二个账号用来验证无范围授权不会出现在会话中。
    await db.query("INSERT INTO role_scopes (id, user_role_id, scope_type) VALUES (?,?,'ALL')", [randomUUID(), grantId]);
    await db.query("INSERT INTO role_permissions (role_id, permission_id) SELECT ?,id FROM permissions WHERE code='workspace:admin'", [roleId]);
    const module = await Test.createTestingModule({ imports: [EltdModule] })
      .overrideProvider(DataSource).useValue(db)
      .overrideProvider(ELTD_AUTH_CONFIG).useValue({ secret: 'eltd-auth-integration-secret-32-bytes', webOrigin: origin, secureCookies: false })
      .compile();
    app = module.createNestApplication();
    await app.init();
  }, 45_000);

  afterAll(async () => {
    await app?.close();
    if (db?.isInitialized) await db.destroy();
    if (owner) {
      try { await owner.query(`DROP DATABASE IF EXISTS \`${schema}\``); } finally { await owner.end(); }
    }
  });

  const http = () => request(app!.getHttpServer());
  const login = (currentPassword = password) => http().post(`${authPath}/login`).set('Origin', origin)
    .send({ username: 'AUTH-001', password: currentPassword }).expect(200);
  const firstCookie = (response: request.Response) => (response.headers['set-cookie'] as unknown as string[])[0];
  const cookie = (response: request.Response) => firstCookie(response).split(';')[0];
  const bearer = (response: request.Response) => `Bearer ${response.body.data.accessToken}`;

  it('rejects unknown credentials, unexpected fields and a different origin', async () => {
    await http().post(`${authPath}/login`).set('Origin', origin).send({ username: 'unknown', password }).expect(401);
    await http().post(`${authPath}/login`).set('Origin', origin).send({ username: 'fixture', password }).expect(401);
    await http().post(`${authPath}/login`).set('Origin', origin).send({ username: 'fixture', password, role: 'admin' }).expect(422);
    await http().post(`${authPath}/login`).set('Origin', 'https://invalid.example').send({ username: 'fixture', password }).expect(403);
  });

  it('delivers a separate HttpOnly cookie and current database permissions', async () => {
    const session = await login();
    expect(firstCookie(session)).toContain('HttpOnly');
    expect(firstCookie(session)).toContain('SameSite=Lax');
    expect(firstCookie(session)).toContain('Path=/api/v1/auth');
    expect(session.body.data).not.toHaveProperty('refreshToken');
    expect(session.body.data.user).toMatchObject({ username: 'AUTH-001', employeeId,
      roleCodes: ['auth-fixture'], permissionCodes: ['workspace:admin'], globalPermissionCodes: ['workspace:admin'] });
    await http().get(`${authPath}/me`).expect(401);
    await http().get(`${authPath}/me`).set('Authorization', bearer(session)).expect(200);
  });

  it('rotates once and revokes the session family on refresh replay', async () => {
    const session = await login();
    const exchange = () => http().post(`${authPath}/refresh`).set('Origin', origin).set('Cookie', cookie(session));
    const responses = await Promise.all([exchange(), exchange()]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 401]);
    const rotated = responses.find(({ status }) => status === 200)!;
    expect(new Date(session.body.data.sessionExpiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(rotated.body.data.sessionExpiresAt).toBe(session.body.data.sessionExpiresAt);
    expect(cookie(rotated)).not.toBe(cookie(session));
    await http().get(`${authPath}/me`).set('Authorization', bearer(rotated)).expect(401);
  });

  it('rejects refresh and logout for a cookie belonging to a different expected account', async () => {
    const other = await http().post(authPath + '/login').set('Origin', origin)
      .send({ username: 'AUTH-002', password }).expect(200);
    expect(other.body.data.user).toMatchObject({ roleCodes: [], permissionCodes: [], globalPermissionCodes: [] });
    for (const operation of ['refresh', 'logout']) {
      await http().post(`${authPath}/${operation}`).set('Origin', origin).set('Cookie', cookie(other))
        .set('X-ELTD-Account', userId).expect(401)
        .expect(({ body, headers }) => {
          expect(body.data.reason).toBe('SESSION_CHANGED');
          expect(headers['set-cookie']).toBeUndefined();
        });
    }
    await http().post(authPath + '/refresh').set('Origin', origin).set('Cookie', cookie(other))
      .set('X-ELTD-Account', other.body.data.user.id).expect(200);
  });

  it('logs out the cookie session and rejects the old access token', async () => {
    const session = await login();
    const logout = () => http().post(`${authPath}/logout`).set('Origin', origin).set('Cookie', cookie(session)).expect(200);
    await logout();
    await logout();
    await http().get(`${authPath}/me`).set('Authorization', bearer(session)).expect(401);
  });

  it('reads role changes and disabled accounts on subsequent requests', async () => {
    const session = await login();
    await db.query("UPDATE roles SET status = 'INACTIVE' WHERE code = 'auth-fixture'");
    try {
      const me = await http().get(`${authPath}/me`).set('Authorization', bearer(session)).expect(200);
      expect(me.body.data.permissionCodes).toEqual([]);
    } finally {
      await db.query("UPDATE roles SET status = 'ACTIVE' WHERE code = 'auth-fixture'");
    }
    await db.query("UPDATE users SET status = 'INACTIVE' WHERE id = ?", [userId]);
    try {
      await http().get(`${authPath}/me`).set('Authorization', bearer(session)).expect(401);
      await http().post(`${authPath}/refresh`).set('Origin', origin).set('Cookie', cookie(session)).expect(401);
    } finally {
      await db.query("UPDATE users SET status = 'ACTIVE' WHERE id = ?", [userId]);
    }
  });

  it('changes the password and revokes all sessions of the account', async () => {
    const first = await login();
    const second = await login();
    const newPassword = 'fixture-password-updated-2026';
    await http().patch(`${authPath}/password`).set('Authorization', bearer(first))
      .send({ oldPassword: password, newPassword }).expect(200);
    await http().get(`${authPath}/me`).set('Authorization', bearer(second)).expect(401);
    await http().post(`${authPath}/login`).set('Origin', origin).send({ username: 'AUTH-001', password }).expect(401);
    await login(newPassword);
  });
});
