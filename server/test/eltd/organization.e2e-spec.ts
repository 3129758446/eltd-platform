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
import { CreateEltdAuth1797501000000 } from '../../src/database/migrations/1797501000000-create-eltd-auth';
import { CreateEltdOrganization1797502000000 } from '../../src/database/migrations/1797502000000-create-eltd-organization';
import { EltdModule } from '../../src/eltd.module';

const origin = 'http://127.0.0.1:5174';
const password = 'organization-fixture-2026';
const schema = `eltd_platform_db_test_${randomUUID().replaceAll('-', '')}`;
const mysqlConfig = {
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
};
const api = '/api/v1';

describe('ELTD M1.2 organization with MySQL', () => {
  let owner: mysql.Connection | undefined;
  let db: DataSource | undefined;
  let app: INestApplication | undefined;
  let admin: string;
  let east: string;
  let west: string;
  let branch: string;
  let position: string;
  let eastEmployee: string;
  let westEmployee: string;
  let branchEmployee: string;
  let supervisorId: string;
  let supervisorUsername: string;
  let supervisorRole: string;
  let scoped: string;

  const http = () => request(app!.getHttpServer());
  const get = (path: string, token = admin) => http().get(api + path).set('Authorization', token);
  const post = (path: string, token = admin) => http().post(api + path).set('Authorization', token);
  const patch = (path: string, token = admin) => http().patch(api + path).set('Authorization', token);
  const put = (path: string, token = admin) => http().put(api + path).set('Authorization', token);
  const login = (username: string) => http().post(api + '/auth/login').set('Origin', origin).send({ username, password });
  const bearer = (response: request.Response) => `Bearer ${response.body.data.accessToken}`;
  const dept = async (name: string, parentId: string | null = null) =>
    (await post('/departments').send({ name, parentId }).expect(201)).body.data.id as string;
  const employee = async (employeeNo: string, deptId: string, displayName: string) =>
    (await post('/employees').send({ employeeNo, deptId, displayName, positionId: position }).expect(201)).body.data.id as string;
  const account = async (username: string) => (await post('/system/users')
    .send({ username, displayName: username, initialPassword: password }).expect(201)).body.data.id as string;

  async function interruptMigrationAfter(match: string) {
    const runner = db!.createQueryRunner();
    const original = runner.query.bind(runner);
    const spy = jest.spyOn(runner, 'query').mockImplementation(async (sql, ...args) => {
      const result = await original(sql, ...args);
      if (sql.startsWith(match)) throw new Error('simulated migration interruption');
      return result;
    });
    try {
      await expect(new CreateEltdOrganization1797502000000().up(runner)).rejects.toThrow('simulated migration interruption');
    } finally {
      spy.mockRestore();
      await runner.release();
    }
  }

  beforeAll(async () => {
    owner = await mysql.createConnection(mysqlConfig);
    await owner.query(`CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4`);
    const config = {
      ELTD_MYSQL_HOST: mysqlConfig.host, ELTD_MYSQL_PORT: String(mysqlConfig.port), ELTD_MYSQL_USER: mysqlConfig.user,
      ELTD_MYSQL_PASSWORD: mysqlConfig.password, ELTD_MYSQL_DATABASE: schema,
    };
    const baseline = createEltdDataSource(config).setOptions({ migrations: [CreateEltdAuth1797501000000] });
    await baseline.initialize();
    try {
      await baseline.runMigrations();
      const userId = randomUUID();
      const roleId = randomUUID();
      const permissionId = randomUUID();
      await baseline.query('INSERT INTO users (id, username, password_hash, display_name) VALUES (?,?,?,?)',
        [userId, 'administrator', await hashPassword(password), '系统管理员']);
      await baseline.query("INSERT INTO roles (id, code, name) VALUES (?, 'admin', '系统管理员')", [roleId]);
      await baseline.query("INSERT INTO permissions (id, code, name) VALUES (?, 'workspace:admin', '管理端')", [permissionId]);
      await baseline.query('INSERT INTO user_roles (id, user_id, role_id) VALUES (?, ?, ?)', [randomUUID(), userId, roleId]);
      await baseline.query('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [roleId, permissionId]);
    } finally {
      await baseline.destroy();
    }
    db = await createEltdDataSource(config).initialize();
    await interruptMigrationAfter('CREATE TABLE positions');
    await interruptMigrationAfter('INSERT INTO role_scopes');
    expect((await db.runMigrations()).map(({ name }) => name)).toContain('CreateEltdOrganization1797502000000');
    expect(await db.runMigrations()).toHaveLength(0);
    const module = await Test.createTestingModule({ imports: [EltdModule] })
      .overrideProvider(DataSource).useValue(db)
      .overrideProvider(ELTD_AUTH_CONFIG).useValue({ secret: 'eltd-organization-integration-32-bytes', webOrigin: origin, secureCookies: false })
      .compile();
    app = module.createNestApplication();
    await app.init();

    admin = bearer(await login('administrator').expect(200));
    east = await dept('东区');
    west = await dept('西区');
    branch = await dept('东区支持部', east);
    position = (await post('/positions').send({ code: 'ENG', name: '工程师' }).expect(201)).body.data.id;
    eastEmployee = await employee('E-01', east, '东区员工');
    westEmployee = await employee('W-01', west, '西区员工');
    branchEmployee = await employee('E-02', branch, '东区支持员工');
    supervisorUsername = 'east-supervisor';
    supervisorId = await account(supervisorUsername);
    supervisorRole = (await post('/system/roles').send({
      code: 'east-supervisor', name: '区域主管', permissionCodes: ['workspace:admin', 'org:read', 'employee:read', 'employee:manage'],
    }).expect(201)).body.data.id;
    // 全组织的其他角色不能把员工权限的部门范围扩大。
    const unrelatedRole = (await post('/system/roles').send({
      code: 'global-navigation', name: '全局入口', permissionCodes: ['workspace:admin'],
    }).expect(201)).body.data.id;
    const target = `/system/users/${supervisorId}/role-grants`;
    const { revision } = (await get(target).expect(200)).body.data;
    await put(target).send({
      revision,
      grants: [
        { roleId: supervisorRole, scopes: [{ scopeType: 'DEPARTMENT_TREE', departmentId: east }] },
        { roleId: unrelatedRole, scopes: [{ scopeType: 'ALL', departmentId: null }] },
      ],
    }).expect(200);
    scoped = bearer(await login(supervisorUsername).expect(200));
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (db?.isInitialized) await db.destroy();
    if (owner) {
      try { await owner.query(`DROP DATABASE IF EXISTS \`${schema}\``); } finally { await owner.end(); }
    }
  });

  it('recovers an interrupted upgrade with an existing administrator and validates DTOs and unique codes', async () => {
    await get('/course-categories').expect(200);
    await http().get(api + '/employees').expect(401);
    await get('/employees').query({ page: '1e2' }).expect(422);
    await post('/departments').send({ name: '缺失父级字段' }).expect(422);
    await patch(`/departments/${west}`).send({}).expect(422);
    await post('/positions').send({ code: 'eng', name: '重复岗位' }).expect(409);
    await post('/employees').send({ employeeNo: 'e-01', displayName: '重复工号', deptId: west, positionId: position }).expect(409);
    const result = await get('/employees').query({ keyword: '东区', page: 2, pageSize: 1, sort: 'employeeNo' }).expect(200);
    expect(result.body.data).toMatchObject({ total: 2, page: 2, pageSize: 1, items: [{ id: branchEmployee }] });
    const canonical = await get('/employees').query({ deptId: east.toUpperCase() }).expect(200);
    expect(canonical.body.data.items).toMatchObject([{ id: eastEmployee }]);
    const literal = await get('/employees').query({ keyword: '%' }).expect(200);
    expect(literal.body.data.total).toBe(0);
  });

  it('rejects department cycles during concurrent moves and blocks disabling an occupied department or position', async () => {
    const a = await dept('竞态 A');
    const b = await dept('竞态 B');
    const results = await Promise.all([
      patch(`/departments/${a}`).send({ parentId: b }),
      patch(`/departments/${b}`).send({ parentId: a }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    await patch(`/departments/${east}`).send({ parentId: branch }).expect(409);
    await patch(`/departments/${east}`).send({ status: 'INACTIVE' }).expect(409);
    await patch(`/positions/${position}`).send({ status: 'INACTIVE' }).expect(409);
  });

  it('uses the scope of the specific permission for lists, trees, detail and both sides of employee transfers', async () => {
    const { body } = await get('/employees', scoped).expect(200);
    expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual([eastEmployee, branchEmployee]);
    const filtered = await get('/employees', scoped).query({ deptId: west }).expect(200);
    expect(filtered.body.data.total).toBe(0);
    const tree = await get('/departments/tree', scoped).expect(200);
    expect(tree.body.data).toMatchObject([{ id: east, children: [{ id: branch }] }]);
    expect(tree.body.data).toHaveLength(1);
    await get(`/employees/${westEmployee}`, scoped).expect(403);
    await patch(`/employees/${westEmployee}`, scoped).send({ displayName: '越权' }).expect(403);
    await patch(`/employees/${eastEmployee}`, scoped).send({ deptId: west }).expect(403);
    await put(`/employees/${eastEmployee}/account`, scoped).send({ userId: null }).expect(403);
    await get(`/employees/${branchEmployee.toUpperCase()}`, scoped).expect(200);
  });

  it('applies exact department grants to an existing session and rejects malformed replacement atomically', async () => {
    const target = `/system/users/${supervisorId}/role-grants`;
    const before = await get(target).expect(200);
    const previousAuth = (await get('/auth/me', scoped).expect(200)).body.data;
    const { revision } = before.body.data;
    await put(target, scoped).send({ revision, grants: [] }).expect(403);
    await put(target).send({ grants: [] }).expect(422);
    await put(target).send({
      revision,
      grants: [{ roleId: supervisorRole, scopes: [{ scopeType: 'ALL', departmentId: east }] }],
    }).expect(422);
    expect(before.body.data.grants).toHaveLength(2);
    const grants = [{ roleId: supervisorRole, scopes: [{ scopeType: 'DEPARTMENT', departmentId: branch }] }];
    await put(target).send({ revision, grants }).expect(200);
    expect((await get(target).expect(200)).body.data.grants).toEqual(grants);
    const refreshedAuth = (await get('/auth/me', scoped).expect(200)).body.data;
    expect(refreshedAuth.permissionCodes).toEqual(previousAuth.permissionCodes);
    expect(refreshedAuth.authorizationVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(refreshedAuth.authorizationVersion).not.toBe(previousAuth.authorizationVersion);
    expect((await get('/departments/tree', scoped).expect(200)).body.data)
      .toMatchObject([{ id: east, children: [{ id: branch }] }]);
    await get(`/employees/${eastEmployee}`, scoped).expect(403);
    await get(`/employees/${branchEmployee}`, scoped).expect(200);
  });

  it('applies one of two replacements from the same authorization revision', async () => {
    const userId = await account('parallel-grants');
    const target = `/system/users/${userId}/role-grants`;
    const { revision } = (await get(target).expect(200)).body.data;
    const responses = await Promise.all([east, west].map((departmentId) => put(target).send({
      revision, grants: [{ roleId: supervisorRole, scopes: [{ scopeType: 'DEPARTMENT', departmentId }] }],
    })));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({ code: 40901, data: { reason: 'VERSION_CONFLICT' } });
    expect((await get(target).expect(200)).body.data).toEqual(responses.find(({ status }) => status === 200)?.body.data);
  });

  it('seeds five read-only business roles and keeps custom roles and department grants manageable', async () => {
    const { items } = (await get('/system/roles?pageSize=100').expect(200)).body.data;
    const system = items.filter((role: { system: boolean }) => role.system);
    expect(system.map((role: { code: string }) => role.code).sort()).toEqual([
      'admin', 'eltd:department-lead', 'eltd:employee', 'eltd:mentor', 'eltd:training-hr',
    ]);
    const lead = system.find((role: { code: string }) => role.code === 'eltd:department-lead');
    const mentor = system.find((role: { code: string }) => role.code === 'eltd:mentor');
    const learner = system.find((role: { code: string }) => role.code === 'eltd:employee');
    const hr = system.find((role: { code: string }) => role.code === 'eltd:training-hr');
    expect(learner.permissionCodes).toEqual([]);
    expect(mentor.permissionCodes).toEqual(['practice:review', 'workspace:admin']);
    expect(hr.permissionCodes).toEqual([
      'analytics:export', 'analytics:read', 'employee:read', 'job:read', 'org:read', 'resource:read',
      'training:plan:cancel', 'training:plan:close', 'training:plan:create', 'training:plan:publish',
      'training:plan:reassign-mentor', 'training:profile:read', 'training:template:read', 'workspace:admin',
    ]);
    await post('/system/roles').send({
      code: 'mixed-domain', name: '混合共享与部门角色', permissionCodes: ['resource:course:manage', 'employee:read'],
    }).expect(422);
    await post('/system/roles').send({
      code: 'content-publishing', name: '共享课程发布', permissionCodes: ['resource:course:publish', 'resource:read'],
    }).expect(201);
    await post('/system/roles').send({
      code: 'restricted-accounts', name: '管理员专属权限', permissionCodes: ['employee:bind'],
    }).expect(403);
    await patch('/system/roles/' + lead.id).send({ permissionCodes: [], status: 'INACTIVE' }).expect(403);
    await post('/system/roles').send({ code: 'ELTD:MENTOR', name: '重复角色', permissionCodes: [] }).expect(409);
    const custom = (await post('/system/roles')
      .send({ code: 'training-record-reader', name: '自定义记录员', permissionCodes: ['employee:read'] }).expect(201)).body.data;
    expect(custom.system).toBe(false);
    await patch('/system/roles/' + custom.id).send({ name: '自定义资料员' }).expect(200);
    await patch('/system/roles/' + custom.id, scoped).send({ permissionCodes: [] }).expect(403);
    // 单人维护权限保留，批量导入和作业读取须再授予独立权限。
    await get('/jobs/employee-import/template', scoped).expect(403);
    await get('/jobs/employee-import', scoped).expect(403);
    await get('/jobs/employee-import/template').expect(200);

    const username = 'multi-dept-role-staff';
    const id = await account(username);
    const target = '/system/users/' + id + '/role-grants';
    const { revision } = (await get(target).expect(200)).body.data;
    const grants = [
      { roleId: lead.id, scopes: [east, west].map((departmentId) => ({ scopeType: 'DEPARTMENT', departmentId })) },
      { roleId: mentor.id, scopes: [{ scopeType: 'DEPARTMENT', departmentId: west }] },
    ];
    await put(target).send({ revision, grants }).expect(200);
    expect((await get(target).expect(200)).body.data.grants).toEqual(expect.arrayContaining([
      expect.objectContaining({ roleId: lead.id, scopes: expect.arrayContaining(grants[0].scopes) }),
      grants[1],
    ]));
    const token = bearer(await login(username).expect(200));
    expect((await get('/auth/me', token).expect(200)).body.data).toMatchObject({
      permissionCodes: ['analytics:read', 'employee:read', 'org:read', 'training:plan:approve', 'training:profile:read', 'workspace:admin', 'practice:review'],
      globalPermissionCodes: [],
    });
    await post('/system/roles', token).send({ code: 'new-role', name: '越权角色', permissionCodes: [] }).expect(403);
  });

  it('keeps privileged account status outside a department manager’s permissions', async () => {
    const username = 'account-operator';
    const userId = await account(username);
    const target = `/system/users/${userId}/role-grants`;
    const { revision } = (await get(target).expect(200)).body.data;
    const { id: roleId } = (await post('/system/roles').send({
      code: 'account-operator', name: '账号操作员', permissionCodes: ['system:users'],
    }).expect(201)).body.data;
    await put(target).send({ revision, grants: [{ roleId, scopes: [{ scopeType: 'ALL', departmentId: null }] }] }).expect(200);
    await put(`/employees/${branchEmployee}/account`).send({ userId }).expect(200);
    const operator = bearer(await login(username).expect(200));
    await patch(`/employees/${branchEmployee}`, scoped).send({ status: 'INACTIVE' }).expect(403);
    expect((await get('/auth/me', operator).expect(200)).body.data.employeeId).toBe(branchEmployee);
    await patch(`/employees/${branchEmployee}`).send({ status: 'INACTIVE' }).expect(200);
    await get('/auth/me', operator).expect(401);
  });

  it('rejects unauthenticated writes before waiting on the organization lock', async () => {
    const runner = db!.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query('SELECT id FROM organization_write_lock WHERE id = 1 FOR UPDATE');
      await http().post(api + '/departments').send({ name: '未经认证', parentId: null }).timeout({ response: 3_000 }).expect(401);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('enforces one employee per account and derives employee identity from the binding', async () => {
    const username = 'employee-account';
    const id = await account(username);
    const token = bearer(await login(username).expect(200));
    await put(`/employees/${eastEmployee}/account`).send({}).expect(422);
    await put(`/employees/${eastEmployee}/account`).send({ userId: id }).expect(200);
    await put(`/employees/${westEmployee}/account`).send({ userId: id }).expect(409);
    expect((await get('/auth/me', token).expect(200)).body.data.employeeId).toBe(eastEmployee);
    await put(`/employees/${eastEmployee}/account`).send({ userId: null }).expect(200);
    expect((await get('/auth/me', token).expect(200)).body.data.employeeId).toBeNull();
  });

  it('revokes a bound account session when an employee is disabled and does not revive it on reactivation', async () => {
    const username = 'employee-to-disable';
    const id = await account(username);
    await put(`/employees/${eastEmployee}/account`).send({ userId: id }).expect(200);
    const token = bearer(await login(username).expect(200));
    await patch(`/employees/${eastEmployee}`).send({ status: 'INACTIVE' }).expect(200);
    await get('/auth/me', token).expect(401);
    await login(username).expect(401);
    await patch(`/employees/${eastEmployee}`).send({ status: 'ACTIVE' }).expect(200);
    await get('/auth/me', token).expect(401);
    await login(username).expect(200);
  });
});
