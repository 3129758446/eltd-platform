import '../../src/config/load-env';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import mysql from 'mysql2/promise';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ELTD_AUTH_CONFIG } from '../../src/eltd/auth/auth.config';
import { hashPassword } from '../../src/eltd/auth/password';
import { createEltdDataSource } from '../../src/eltd/database/config';
import { CreateEltdCourseCategories1797503000000 } from '../../src/eltd/database/migrations/1797503000000-create-eltd-course-categories';
import { EltdModule } from '../../src/eltd/eltd.module';

const origin = 'http://127.0.0.1:5174';
const password = 'category-fixture-2026';
const schema = `eltd_platform_db_test_${randomUUID().replaceAll('-', '')}`;
const mysqlConfig = {
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
};
const path = '/api/v1/course-categories';

describe('ELTD M1.3 course categories with MySQL', () => {
  let owner: mysql.Connection | undefined;
  let db: DataSource | undefined;
  let app: INestApplication | undefined;
  let editor: string;
  let reader: string;
  let scopedEditor: string;
  let unrelated: string;

  const http = () => request(app!.getHttpServer());
  const list = (token = editor) => http().get(path).set('Authorization', token);
  const create = (token = editor) => http().post(path).set('Authorization', token);
  const patch = (id: string, token = editor) => http().patch(`${path}/${id}`).set('Authorization', token);

  beforeAll(async () => {
    owner = await mysql.createConnection(mysqlConfig);
    await owner.query(`CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4`);
    db = await createEltdDataSource({
      ELTD_MYSQL_HOST: mysqlConfig.host, ELTD_MYSQL_PORT: String(mysqlConfig.port), ELTD_MYSQL_USER: mysqlConfig.user,
      ELTD_MYSQL_PASSWORD: mysqlConfig.password, ELTD_MYSQL_DATABASE: schema,
    }).initialize();
    await db.runMigrations();
    const departmentId = randomUUID();
    await db.query('INSERT INTO departments (id, name) VALUES (?, ?)', [departmentId, '测试部门']);
    const passwordHash = await hashPassword(password);
    const module = await Test.createTestingModule({ imports: [EltdModule] })
      .overrideProvider(DataSource).useValue(db)
      .overrideProvider(ELTD_AUTH_CONFIG).useValue({ secret: 'eltd-resource-integration-32-bytes', webOrigin: origin, secureCookies: false })
      .compile();
    app = module.createNestApplication();
    await app.init();

    const createSession = async (username: string, permissions: string[], scoped = false) => {
      const userId = randomUUID();
      await db!.query('INSERT INTO users (id, username, password_hash, display_name) VALUES (?, ?, ?, ?)',
        [userId, username, passwordHash, username]);
      if (permissions.length) {
        const roleId = randomUUID();
        const grantId = randomUUID();
        await db!.query('INSERT INTO roles (id, code, name) VALUES (?, ?, ?)', [roleId, username, username]);
        await db!.query('INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code IN (?)',
          [roleId, permissions]);
        await db!.query('INSERT INTO user_roles (id, user_id, role_id) VALUES (?, ?, ?)', [grantId, userId, roleId]);
        await db!.query('INSERT INTO role_scopes (id, user_role_id, scope_type, department_id) VALUES (?, ?, ?, ?)',
          [randomUUID(), grantId, scoped ? 'DEPARTMENT' : 'ALL', scoped ? departmentId : null]);
      }
      const { body } = await http().post('/api/v1/auth/login').set('Origin', origin).send({ username, password }).expect(200);
      return `Bearer ${body.data.accessToken}`;
    };
    const read = ['resource:read'];
    const manage = [...read, 'resource:category:manage'];
    editor = await createSession('category-editor', manage);
    reader = await createSession('category-reader', read);
    scopedEditor = await createSession('category-scoped', manage, true);
    unrelated = await createSession('existing-org-admin', ['org:manage']);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (db?.isInitialized) await db.destroy();
    if (owner) {
      try { await owner.query(`DROP DATABASE IF EXISTS \`${schema}\``); } finally { await owner.end(); }
    }
  });

  it('requires resource permissions and full organization scope for writes', async () => {
    await http().get(path).expect(401);
    await list(unrelated).expect(403);
    await list(reader).expect(200);
    await list(scopedEditor).expect(200);
    const { body: scopedProfile } = await http().get('/api/v1/auth/me').set('Authorization', scopedEditor).expect(200);
    expect(scopedProfile.data.permissionCodes).toContain('resource:category:manage');
    expect(scopedProfile.data.globalPermissionCodes).not.toContain('resource:category:manage');
    const { body: fullProfile } = await http().get('/api/v1/auth/me').set('Authorization', editor).expect(200);
    expect(fullProfile.data.globalPermissionCodes).toContain('resource:category:manage');
    await create(reader).send({ name: 'Reader category' }).expect(403);
    await create(scopedEditor).send({ name: 'Scoped category' }).expect(403);
    const { body } = await create().send({ name: 'Managed category' }).expect(201);
    await patch(body.data.id, reader).send({ status: 'INACTIVE' }).expect(403);
    await patch(body.data.id, scopedEditor).send({ status: 'INACTIVE' }).expect(403);
  });

  it('trims, renames, filters and reactivates persisted categories without changing their IDs', async () => {
    const original = (await create().send({ name: ' 安全%培训 ' }).expect(201)).body.data;
    expect(original).toMatchObject({ name: '安全%培训', status: 'ACTIVE' });
    const renamed = (await patch(original.id.toUpperCase()).send({ name: '安全%培训 A' }).expect(200)).body.data;
    expect(renamed).toEqual({ ...original, name: '安全%培训 A' });
    await create().send({ name: '安全%培训 B' }).expect(201);
    await create().send({ name: '安全培训' }).expect(201);
    const page = (await list().query({ keyword: '%', page: 1, pageSize: 1 }).expect(200)).body.data;
    expect(page).toMatchObject({ items: [renamed], total: 2, page: 1, pageSize: 1 });
    const disabled = (await patch(original.id).send({ status: 'INACTIVE' }).expect(200)).body.data;
    expect(disabled).toEqual({ ...renamed, status: 'INACTIVE' });
    expect((await list().query({ status: 'INACTIVE' }).expect(200)).body.data.items).toContainEqual(disabled);
    expect((await list().query({ status: 'ACTIVE' }).expect(200)).body.data.items).not.toContainEqual(disabled);
    expect((await patch(original.id).send({ status: 'ACTIVE' }).expect(200)).body.data).toEqual(renamed);
  });

  it('rejects invalid DTOs and resolves concurrent duplicate names with a conflict', async () => {
    await list().query({ pageSize: 101 }).expect(422);
    await create().send({ name: ' ', status: 'INACTIVE' }).expect(422);
    await patch(randomUUID()).send({}).expect(422);
    await patch(randomUUID()).send({ status: 'inactive' }).expect(422);
    await patch(randomUUID()).send({ name: 'Missing category' }).expect(404);
    const outcomes = await Promise.all(['Concurrent category', 'concurrent category'].map((name) => create().send({ name })));
    expect(outcomes.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(outcomes.find(({ status }) => status === 409)?.body).toMatchObject({ data: { reason: 'STATE_CONFLICT' } });
  });

  it('resumes against a compatible table and rejects drift in the status default and check expression', async () => {
    const runner = db!.createQueryRunner();
    const migrate = () => new CreateEltdCourseCategories1797503000000().up(runner);
    const alter = (clause: string) => runner.query('ALTER TABLE course_categories ' + clause);
    try {
      await expect(migrate()).resolves.toBeUndefined();
      await alter('ALTER COLUMN status DROP DEFAULT');
      try {
        await expect(migrate()).rejects.toThrow('默认值或状态约束');
      } finally {
        await alter("ALTER COLUMN status SET DEFAULT 'ACTIVE'");
      }

      await alter('DROP CHECK course_categories_chk_1, ADD CONSTRAINT course_categories_chk_1 CHECK (CHAR_LENGTH(status) > 0)');
      try {
        await expect(migrate()).rejects.toThrow('默认值或状态约束');
      } finally {
        await alter("DROP CHECK course_categories_chk_1, ADD CONSTRAINT course_categories_chk_1 CHECK (status COLLATE utf8mb4_bin IN ('ACTIVE', 'INACTIVE'))");
      }
      await expect(migrate()).resolves.toBeUndefined();
    } finally {
      await runner.release();
    }
  });
});
