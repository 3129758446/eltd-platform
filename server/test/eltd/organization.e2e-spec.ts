import './load-test-env';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import mysql from 'mysql2/promise';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ELTD_AUTH_CONFIG } from '../../src/auth/auth.config';
import { EltdAuthService } from '../../src/auth/auth.service';
import { hashPassword } from '../../src/auth/password';
import { createEltdDataSource } from '../../src/database/config';
import { CreateEltdAuth1797501000000 } from '../../src/database/migrations/1797501000000-create-eltd-auth';
import { CreateEltdOrganization1797502000000 } from '../../src/database/migrations/1797502000000-create-eltd-organization';
import { ProvisionEltdEmployeeLogins1797524000000 } from '../../src/database/migrations/1797524000000-provision-eltd-employee-logins';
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
  const login = (username: string, secret = username === 'administrator' ? password : username) =>
    http().post(api + '/auth/login').set('Origin', origin).send({ username, password: secret });
  const bearer = (response: request.Response) => `Bearer ${response.body.data.accessToken}`;
  const dept = async (name: string, parentId: string | null = null) =>
    (await post('/departments').send({ name, parentId }).expect(201)).body.data.id as string;
  const createEmployee = async (employeeNo: string, deptId: string, displayName: string) =>
    (await post('/employees').send({ employeeNo, deptId, displayName, positionId: position }).expect(201)).body.data;
  const employee = async (employeeNo: string, deptId: string, displayName: string) =>
    (await createEmployee(employeeNo, deptId, displayName)).id as string;
  const employeeAccount = async (employeeNo: string) => (await createEmployee(employeeNo, west, employeeNo)).userId as string;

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
    supervisorId = await employeeAccount(supervisorUsername);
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
    await post('/employees').send({ employeeNo: 'Administrator', displayName: '保留名称', deptId: west, positionId: position }).expect(409);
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
    expect(tree.body.data).toMatchObject([{ id: east, activeEmployeeCount: 2, children: [{ id: branch, activeEmployeeCount: 1 }] }]);
    expect(tree.body.data).toHaveLength(1);
    await get('/positions', scoped).expect(200).expect(({ body }) =>
      expect(body.data.items).toMatchObject([{ id: position, activeEmployeeCount: 2 }]));
    await get('/positions').expect(200).expect(({ body }) =>
      expect(body.data.items).toMatchObject([{ id: position, activeEmployeeCount: 4 }]));
    await get('/employees').query({ keyword: supervisorUsername }).expect(200).expect(({ body }) =>
      expect(body.data.items).toMatchObject([{ userId: supervisorId, roles: expect.arrayContaining([
        { code: 'east-supervisor', name: '区域主管' }, { code: 'global-navigation', name: '全局入口' },
      ]) }]));
    await get(`/employees/${westEmployee}`, scoped).expect(403);
    await patch(`/employees/${westEmployee}`, scoped).send({ displayName: '越权' }).expect(403);
    await patch(`/employees/${eastEmployee}`, scoped).send({ deptId: west }).expect(403);
    await http().delete(`${api}/employees/${eastEmployee}`).set('Authorization', scoped).expect(403);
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
      .toMatchObject([{ id: east, activeEmployeeCount: null, children: [{ id: branch, activeEmployeeCount: 1 }] }]);
    await get(`/employees/${eastEmployee}`, scoped).expect(403);
    await get(`/employees/${branchEmployee}`, scoped).expect(200);
  });

  it('applies one of two replacements from the same authorization revision', async () => {
    const userId = await employeeAccount('parallel-grants');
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
      code: 'restricted-exports', name: '管理员专属权限', permissionCodes: ['analytics:export:manage'],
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
    const id = await employeeAccount(username);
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
    const { userId } = (await get(`/employees/${branchEmployee}`).expect(200)).body.data;
    const target = `/system/users/${userId}/role-grants`;
    const { revision } = (await get(target).expect(200)).body.data;
    const { id: roleId } = (await post('/system/roles').send({
      code: 'account-operator', name: '账号操作员', permissionCodes: ['system:users'],
    }).expect(201)).body.data;
    await put(target).send({ revision, grants: [{ roleId, scopes: [{ scopeType: 'ALL', departmentId: null }] }] }).expect(200);
    const operator = bearer(await login('E-02').expect(200));
    await patch(`/employees/${branchEmployee}`, scoped).send({ status: 'INACTIVE' }).expect(403);
    expect((await get('/auth/me', operator).expect(200)).body.data.employeeId).toBe(branchEmployee);
    await patch(`/employees/${branchEmployee}`).send({ status: 'INACTIVE' }).expect(200);
    await get('/auth/me', operator).expect(401);
    await get('/positions', scoped).expect(200).expect(({ body }) =>
      expect(body.data.items).toMatchObject([{ id: position, activeEmployeeCount: 0 }]));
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

  it('provisions account login transactionally with the employee number as its initial password', async () => {
    const username = 'NEW-EMPLOYEE';
    const { id, userId } = await createEmployee(username, west, '自动开户');
    await login(username, password).expect(401);
    const token = bearer(await login(username).expect(200));
    expect((await get('/auth/me', token).expect(200)).body.data).toMatchObject({ id: userId, username, employeeId: id });
    await login('employee-' + userId, username).expect(401);
    await patch('/auth/password', token).send({ oldPassword: username, newPassword: password }).expect(200);
    await login(username).expect(401);
    await login(username, password).expect(200);
  });

  it('revokes a bound account session when an employee is disabled and does not revive it on reactivation', async () => {
    const username = 'E-01';
    const token = bearer(await login(username).expect(200));
    await patch(`/employees/${eastEmployee}`).send({ status: 'INACTIVE' }).expect(200);
    await get('/auth/me', token).expect(401);
    await login(username).expect(401);
    await patch(`/employees/${eastEmployee}`).send({ status: 'ACTIVE' }).expect(200);
    await get('/auth/me', token).expect(401);
    await login(username).expect(200);
  });

  it('lets an administrator delete an unreferenced employee, revokes sessions and preserves frozen members', async () => {
    const username = 'DELETE-STAFF';
    const { id, userId } = await createEmployee(username, west, '无业务历史的员工');
    const remove = (employeeId: string, token = admin) => http().delete(`${api}/employees/${employeeId}`).set('Authorization', token);
    const token = bearer(await login(username).expect(200));
    await remove(id, token).expect(403);
    await remove(id).expect(200);
    await get(`/employees/${id}`).expect(404);
    await get('/auth/me', token).expect(401);
    await login(username).expect(401);
    const recreated = await createEmployee(username, west, '新员工');
    expect(recreated.userId).not.toBe(userId);
    const [{ id: ownerId }] = await db!.query("SELECT id FROM users WHERE username='administrator'");
    const planId = randomUUID(), membership = randomUUID();
    await db!.query(`INSERT INTO training_plans (id,name,mode,draft_config,created_by,owner_id)
      VALUES (?,'冻结员工测试','QUICK',JSON_OBJECT(),?,?)`, [planId, ownerId, ownerId]);
    await db!.query(`INSERT INTO plan_members (id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name)
      VALUES (?,?,?,?,?)`, [membership, planId, recreated.id, west, '西区']);
    await remove(recreated.id).expect(409);
    await get(`/employees/${recreated.id}`).expect(200);
    expect(await db!.query('SELECT id FROM plan_members WHERE id = ?', [membership])).toEqual([{ id: membership }]);
  });

  it('backfills old employees once without changing existing credentials or employment status', async () => {
    const existing = await createEmployee('MIGRATION-LINKED', west, '已有账号');
    await db!.query(`UPDATE users u JOIN users a ON a.username = 'administrator'
      SET u.password_hash = a.password_hash WHERE u.id = ?`, [existing.userId]);
    const legacyId = randomUUID();
    await db!.query(`INSERT INTO employees (id,employee_no,display_name,dept_id,position_id,status)
      VALUES (?,'MIGRATION-STAFF','旧员工',?,?,'INACTIVE')`, [legacyId, west, position]);
    const row = () => db!.query('SELECT user_id AS userId,status FROM employees WHERE id = ?', [legacyId]);
    const migration = new ProvisionEltdEmployeeLogins1797524000000();
    const runMigration = async () => {
      const runner = db!.createQueryRunner();
      await runner.startTransaction();
      try {
        await migration.up(runner);
        await runner.commitTransaction();
      } catch (error) {
        await runner.rollbackTransaction();
        throw error;
      } finally { await runner.release(); }
    };
    await runMigration();
    const afterFirst = await row();
    expect(afterFirst).toEqual([{ userId: expect.any(String), status: 'INACTIVE' }]);
    await runMigration();
    expect(await row()).toEqual(afterFirst);
    const [{ same }] = await db!.query(`SELECT u.password_hash = a.password_hash AS same
      FROM users u JOIN users a ON a.username = 'administrator' WHERE u.id = ?`, [existing.userId]);
    expect(Number(same)).toBe(1);
  });
  it('lets scoped HR read the whole directory while training selection and writes remain restricted', async () => {
    const account = await createEmployee('HR-ORG-READ', west, '组织只读 HR');
    const [role] = await db!.query("SELECT id FROM roles WHERE code = 'eltd:training-hr'");
    const { id: roleManagerId } = (await post('/system/roles').send({
      code: 'hr-test-role-manager', name: '角色配置测试', permissionCodes: ['system:roles'],
    }).expect(201)).body.data;
    const grantsPath = `/system/users/${account.userId}/role-grants`;
    const { revision } = (await get(grantsPath).expect(200)).body.data;
    await put(grantsPath).send({ revision, grants: [
      { roleId: role.id, scopes: [{ scopeType: 'DEPARTMENT_TREE', departmentId: east }] },
      { roleId: roleManagerId, scopes: [{ scopeType: 'ALL', departmentId: null }] },
    ] }).expect(200);
    const { accessToken } = await app!.get(EltdAuthService).login('HR-ORG-READ', 'HR-ORG-READ');
    const token = `Bearer ${accessToken}`;
    await get('/auth/me', token).expect(200).expect(({ body }) => {
      expect(body.data.globalPermissionCodes).toEqual(expect.arrayContaining(['org:read', 'employee:read']));
      expect(body.data.globalPermissionCodes).not.toContain('training:plan:create');
    });
    await get('/departments/tree', token).expect(200).expect(({ body }) =>
      expect(body.data.map(({ id }: { id: string }) => id)).toEqual(expect.arrayContaining([east, west])));
    await get('/positions', token).expect(200).expect(({ body }) =>
      expect(body.data.items).toContainEqual(expect.objectContaining({ id: position })));
    await get('/employees', token).expect(200).expect(({ body }) => {
      expect(body.data.items).toContainEqual(expect.objectContaining({ id: eastEmployee, canReadTrainingProfile: true }));
      expect(body.data.items).toContainEqual(expect.objectContaining({ id: westEmployee, canReadTrainingProfile: false }));
    });
    await get(`/employees/${eastEmployee}`, token).expect(200);
    await get(`/employees/${westEmployee}`, token).expect(200);
    await get(`/employees/${eastEmployee}/training-profile`, token).expect(200);
    await get(`/employees/${westEmployee}/training-profile`, token).expect(403);
    await get('/training-plans/employee-options', token).query({ deptId: west }).expect(200)
      .expect(({ body }) => expect(body.data.total).toBe(0));
    await patch(`/departments/${east}`, token).send({ name: '无维护权' }).expect(403);
    await patch(`/positions/${position}`, token).send({ name: '无维护权' }).expect(403);
    await patch(`/employees/${eastEmployee}`, token).send({ displayName: '无维护权' }).expect(403);
    await post('/system/roles', token).send({
      code: 'hr-test-delegate', name: '转授组织读取', permissionCodes: ['org:read'],
    }).expect(403);
  });
});
