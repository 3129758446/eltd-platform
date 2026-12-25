import './load-test-env';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { dirname, join, resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import mysql from 'mysql2/promise';
import request from 'supertest';
import { Workbook } from 'exceljs';
import { Queue } from 'bullmq';
import { DataSource, QueryFailedError } from 'typeorm';
import { ELTD_AUTH_CONFIG } from '../../src/auth/auth.config';
import { EltdAuthService } from '../../src/auth/auth.service';
import { hashPassword } from '../../src/auth/password';
import { createEltdDataSource } from '../../src/database/config';
import { CreateEltdCourseCategories1797503000000 } from '../../src/database/migrations/1797503000000-create-eltd-course-categories';
import { CreateEltdCourses1797504000000 } from '../../src/database/migrations/1797504000000-create-eltd-courses';
import { EltdModule } from '../../src/eltd.module';
import { LearningService } from '../../src/learning/learning.service';
import { AnalyticsService } from '../../src/analytics/analytics.service';
import { OrganizationAccess } from '../../src/organization/organization-access';
import { exportQueueName, ResultExportWorker } from '../../src/analytics/result-export.worker';
import { importHeader, importSheet, workbookMime } from '../../src/organization/employee-import-workbook';
import { importQueueName } from '../../src/organization/employee-import.service';
import { EltdCourseService } from '../../src/resources/course.service';
import { PlanService } from '../../src/training/plan.service';
import { dispatchId, PublishQueue, publishConnection, queueName } from '../../src/training/publish-queue';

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
const redisTestUrl = process.env.ELTD_REDIS_TEST_URL;

describe('ELTD M1.3 course resources with MySQL', () => {
  let owner: mysql.Connection | undefined;
  let db: DataSource | undefined;
  let app: INestApplication | undefined;
  let editor: string;
  let reader: string;
  let scopedEditor: string;
  let unrelated: string;
  let writeOnly: string;
  let draftManager: string;
  let publisherOnly: string;
  let templateManager: string;
  let templatePublisher: string;
  let scopedPlanner: string;
  let approverOnly: string;
  let scopedApprover: string;
  let transferOperator: string;
  let scopedTransferOperator: string;
  let learnerA: string;
  let learnerB: string;
  let mentor: string;
  let nextMentor: string;
  let mentorOperator: string;
  let profileReader: string;
  let statisticsReader: string;
  let scopedStatisticsReader: string;
  let resultExporter: string;
  let scopedResultExporter: string;
  let exportManager: string;
  let employeeImporter: string;
  let scopedImporter: string;
  let otherImporter: string;
  let rosterReader: string;
  const operatorDepartment = randomUUID();
  const operatorPosition = randomUUID();
  let plannerDepartment: string;
  let fileDirectory: string;
  const previousFileDirectory = process.env.ELTD_FILE_DIR;
  const previousRedisUrl = process.env.ELTD_REDIS_URL;
  const previousEltdDatabase = process.env.ELTD_MYSQL_DATABASE;

  const http = () => request(app!.getHttpServer());
  const list = (token = editor) => http().get(path).set('Authorization', token);
  const create = (token = editor) => http().post(path).set('Authorization', token);
  const patch = (id: string, token = editor) => http().patch(`${path}/${id}`).set('Authorization', token);

  beforeAll(async () => {
    fileDirectory = await mkdtemp(join(tmpdir(), 'eltd-attachment-test-'));
    process.env.ELTD_FILE_DIR = fileDirectory;
    if (redisTestUrl) {
      process.env.ELTD_REDIS_URL = redisTestUrl;
      process.env.ELTD_MYSQL_DATABASE = schema;
    } else delete process.env.ELTD_REDIS_URL;
    owner = await mysql.createConnection(mysqlConfig);
    await owner.query(`CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4`);
    db = await createEltdDataSource({
      ELTD_MYSQL_HOST: mysqlConfig.host, ELTD_MYSQL_PORT: String(mysqlConfig.port), ELTD_MYSQL_USER: mysqlConfig.user,
      ELTD_MYSQL_PASSWORD: mysqlConfig.password, ELTD_MYSQL_DATABASE: schema,
    }).initialize();
    await db.runMigrations();
    const departmentId = randomUUID();
    plannerDepartment = departmentId;
    await db.query('INSERT INTO departments (id, name) VALUES (?, ?)', [departmentId, '测试部门']);
    await db.query("INSERT INTO departments (id,name) VALUES (?,'操作员档案部门')", [operatorDepartment]);
    await db.query("INSERT INTO positions (id,code,name) VALUES (?,'TEST-OPERATOR','操作员岗位')", [operatorPosition]);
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
      await db!.query('INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES (?,?,?,?,?,?)',
        [randomUUID(), username, username, userId, operatorDepartment, operatorPosition]);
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
      // 业务用例直接建立真实会话，HTTP 登录限流由认证集成套件覆盖。
      const { accessToken } = await module.get(EltdAuthService).login(username, password);
      return `Bearer ${accessToken}`;
    };
    const read = ['resource:read'];
    const manage = [...read, 'resource:category:manage', 'resource:course:manage', 'resource:course:publish', 'system:audit:read',
      'training:template:read', 'training:template:manage', 'training:template:publish', 'training:plan:create', 'employee:read', 'job:read',
      'training:plan:publish', 'training:plan:direct-publish', 'training:plan:close', 'training:plan:cancel'];
    editor = await createSession('category-editor', manage);
    reader = await createSession('category-reader', read);
    scopedEditor = await createSession('category-scoped', manage, true);
    unrelated = await createSession('existing-org-admin', ['org:manage']);
    writeOnly = await createSession('draft-write-only', ['resource:course:manage']);
    draftManager = await createSession('draft-manager', [...read, 'resource:course:manage']);
    publisherOnly = await createSession('publisher-only', [...read, 'resource:course:publish']);
    templateManager = await createSession('template-manager', [...read, 'training:template:read', 'training:template:manage']);
    templatePublisher = await createSession('template-publisher', [...read, 'training:template:read', 'training:template:publish']);
    scopedPlanner = await createSession('scoped-planner', [...read, 'training:plan:create', 'training:template:read', 'employee:read'], true);
    approverOnly = await createSession('plan-approver', ['training:plan:approve']);
    scopedApprover = await createSession('scoped-plan-approver', ['training:plan:approve'], true);
    transferOperator = await createSession('plan-takeover', [...read, 'training:plan:transfer-owner', 'training:plan:create', 'training:template:read', 'employee:read', 'job:read',
      'training:plan:publish', 'training:plan:direct-publish']);
    scopedTransferOperator = await createSession('scoped-plan-takeover', ['training:plan:transfer-owner'], true);
    learnerA = await createSession('learning-a', []);
    learnerB = await createSession('learning-b', []);
    mentor = await createSession('learning-mentor', ['practice:review'], true);
    nextMentor = await createSession('learning-next-mentor', ['practice:review'], true);
    mentorOperator = await createSession('mentor-operator', ['training:plan:reassign-mentor'], true);
    profileReader = await createSession('profile-reader', ['employee:read', 'training:profile:read'], true);
    statisticsReader = await createSession('statistics-reader', ['analytics:read']);
    scopedStatisticsReader = await createSession('statistics-scoped-reader', ['analytics:read'], true);
    resultExporter = await createSession('result-exporter', ['job:read', 'analytics:read', 'analytics:export']);
    scopedResultExporter = await createSession('result-scoped-exporter', ['job:read', 'analytics:read', 'analytics:export'], true);
    exportManager = await createSession('result-export-manager', []);
    const exportAdminGrant = randomUUID();
    await db.query(`INSERT INTO user_roles (id,user_id,role_id) SELECT ?,u.id,r.id FROM users u CROSS JOIN roles r
      WHERE u.username='result-export-manager' AND r.code='admin'`, [exportAdminGrant]);
    await db.query("INSERT INTO role_scopes (id,user_role_id,scope_type) VALUES (?,?, 'ALL')", [randomUUID(), exportAdminGrant]);
    const importGrants = ['employee:manage', 'employee:import', 'job:read'];
    employeeImporter = await createSession('employee-importer', importGrants);
    scopedImporter = await createSession('employee-scoped-importer', importGrants, true);
    otherImporter = await createSession('employee-other-importer', importGrants, true);
    rosterReader = await createSession('profile-roster-only', ['employee:read']);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (redisTestUrl) {
      for (const name of [queueName, exportQueueName, importQueueName]) {
        const queue = new Queue(name, { prefix: schema, connection: { ...publishConnection(redisTestUrl), commandTimeout: 2500 } });
        try { await queue.obliterate({ force: true }); } finally { await queue.close(); }
      }
    }
    if (db?.isInitialized) await db.destroy();
    if (owner) {
      try { await owner.query(`DROP DATABASE IF EXISTS \`${schema}\``); } finally { await owner.end(); }
    }
    if (previousFileDirectory === undefined) delete process.env.ELTD_FILE_DIR;
    else process.env.ELTD_FILE_DIR = previousFileDirectory;
    if (previousRedisUrl === undefined) delete process.env.ELTD_REDIS_URL;
    else process.env.ELTD_REDIS_URL = previousRedisUrl;
    if (previousEltdDatabase === undefined) delete process.env.ELTD_MYSQL_DATABASE;
    else process.env.ELTD_MYSQL_DATABASE = previousEltdDatabase;
    if (fileDirectory && dirname(resolve(fileDirectory)) === resolve(tmpdir())) await rm(fileDirectory, { recursive: true, force: true });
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

  const courses = '/api/v1/courses';
  const versionPath = (id: string) => `/api/v1/course-versions/${id}`;
  const authGet = (url: string, token = editor) => http().get(url).set('Authorization', token);
  const authPost = (url: string, token = editor) => http().post(url).set('Authorization', token);
  const courseFixture = async (title: string) => {
    const { body: { data: category } } = await create().send({ name: title + '分类' }).expect(201);
    const { body: { data: course } } = await authPost(courses).send({ title, categoryId: category.id }).expect(201);
    return { course, category };
  };
  const draftPath = (id: string) => `${versionPath(id)}/draft`;
  const save = (id: string, token = editor) => http().put(draftPath(id)).set('Authorization', token);
  const draft = { revision: 1, title: '版本标题', summary: '版本简介', content: '## 培训正文\n\n 保留换行', estimatedMinutes: 25, fileIds: [] };

  it('filters courses and enforces department scope and inactive category assignment rules', async () => {
    const { course, category } = await courseFixture('课程范围');
    await authPost(courses, scopedEditor).send({ title: '无权', categoryId: category.id }).expect(403);
    await authPost(courses, reader).send({ title: '只读', categoryId: category.id }).expect(403);
    await authGet(courses, reader).query({ categoryId: category.id.toUpperCase(), keyword: '范围' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ items: [course], total: 1 }));
    await authGet(`${courses}/${course.id}`, reader).expect(200);
    const versions = `${courses}/${course.id}/versions`;
    const { body: { data: version } } = await authPost(versions).send({}).expect(201);
    await patch(category.id).send({ status: 'INACTIVE' }).expect(200);
    await authPost(courses).send({ title: '停用分类', categoryId: category.id }).expect(409);
    await authPost(versions).send({}).expect(409);
    const { course: other } = await courseFixture('另一个课程');
    const edit = (id: string) => http().patch(`${courses}/${id}`).set('Authorization', editor);
    await edit(other.id).send({ categoryId: category.id }).expect(409);
    await edit(course.id).send({ title: '课程改名' }).expect(200);
    await save(version.id).send(draft).expect(200);
    await edit(course.id).send({ status: 'INACTIVE' }).expect(200);
    await edit(course.id).send({ status: 'ACTIVE' }).expect(409);
    await patch(category.id).send({ status: 'ACTIVE' }).expect(200);
    await edit(course.id).send({ status: 'ACTIVE' }).expect(200);
    await authPost(versions).send({}).expect(201);
  });

  it('isolates draft access and allows a single winner when two editors save the same revision', async () => {
    const { course } = await courseFixture('草稿并发');
    const versions = `${courses}/${course.id}/versions`;
    const { body: { data: initial } } = await authPost(versions).send({ sourceVersionId: null }).expect(201);
    expect(initial).toMatchObject({ courseId: course.id, versionNo: 1, revision: 1, status: 'DRAFT', title: course.title, fileIds: [] });
    await authGet(versionPath(initial.id), reader).expect(403);
    await authGet(versionPath(initial.id), scopedEditor).expect(403);
    await authGet(versions, reader).expect(200).expect(({ body }) => expect(body.data.total).toBe(0));
    await save(initial.id, scopedEditor).send(draft).expect(403);
    await save(initial.id).send({ ...draft, fileIds: [randomUUID()] }).expect(422);
    await save(initial.id).send({ ...draft, estimatedMinutes: 1441 }).expect(422);
    const responses = await Promise.all([draft, { ...draft, content: '# 另一份正文' }].map((value) =>
      save(initial.id).send(value)));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(responses.find(({ status }) => status === 409)?.body).toMatchObject({ code: 40901, data: { reason: 'VERSION_CONFLICT' } });
    const latest = (await authGet(versionPath(initial.id)).expect(200)).body.data;
    expect(latest).toEqual(responses.find(({ status }) => status === 200)?.body.data);
    expect(latest).toMatchObject({ revision: 2, status: 'DRAFT' });
  });

  it('allocates distinct version numbers and copies only from the same course', async () => {
    const { course } = await courseFixture('课程版本复制');
    const url = `${courses}/${course.id}/versions`;
    const { body: { data: source } } = await authPost(url).send({}).expect(201);
    await save(source.id).send(draft).expect(200);
    await authGet(versionPath(source.id), writeOnly).expect(403);
    await authPost(url, writeOnly).send({ sourceVersionId: source.id }).expect(403);
    await save(source.id, writeOnly).send({ ...draft, revision: 2 }).expect(403);
    const { course: other } = await courseFixture('不相关版本');
    await authPost(`${courses}/${other.id}/versions`).send({ sourceVersionId: source.id }).expect(404);
    const copies = await Promise.all([source.id, source.id].map((sourceVersionId) => authPost(url).send({ sourceVersionId }).expect(201)));
    const versions = copies.map(({ body }) => body.data);
    expect(versions.map(({ versionNo }) => versionNo).sort()).toEqual([2, 3]);
    for (const version of versions) {
      expect(version).toMatchObject({ ...draft, status: 'DRAFT', courseId: course.id });
      expect(version.id).not.toBe(source.id);
    }
    await authGet(url).query({ page: 2, pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 3, items: [{ versionNo: 2 }] }));
  });

  it('keeps published version content immutable at the draft endpoint', async () => {
    const { course } = await courseFixture('历史版本');
    const { body: { data: version } } = await authPost(`${courses}/${course.id}/versions`).send({}).expect(201);
    await db!.query("UPDATE course_versions SET status = 'PUBLISHED', published_at = UTC_TIMESTAMP(3) WHERE id = ?", [version.id]);
    await authGet(versionPath(version.id), reader).expect(200);
    await save(version.id).send(draft).expect(409);
    const published = (await authGet(versionPath(version.id)).expect(200)).body.data;
    expect(published).toMatchObject({ status: 'PUBLISHED', content: '', revision: 1 });
  });

  it('resumes the course migration only when critical defaults and the existing checks match', async () => {
    const runner = db!.createQueryRunner();
    const migrate = () => new CreateEltdCourses1797504000000().up(runner);
    try {
      await expect(migrate()).resolves.toBeUndefined();
      await runner.query('ALTER TABLE course_versions ALTER COLUMN revision DROP DEFAULT');
      try {
        await expect(migrate()).rejects.toThrow('course_versions');
      } finally {
        await runner.query('ALTER TABLE course_versions ALTER COLUMN revision SET DEFAULT 1');
      }

      await runner.query("ALTER TABLE courses DROP CHECK courses_chk_1, ADD CONSTRAINT courses_chk_1 CHECK (status IN ('ACTIVE', 'IN ACTIVE'))");
      try {
        await expect(migrate()).rejects.toThrow('courses');
      } finally {
        await runner.query("ALTER TABLE courses DROP CHECK courses_chk_1, ADD CONSTRAINT courses_chk_1 CHECK (status IN ('ACTIVE', 'INACTIVE'))");
      }
      await expect(migrate()).resolves.toBeUndefined();
    } finally {
      await runner.release();
    }
  });

  const publish = (id: string, token = editor) => authPost(versionPath(id) + '/publish', token);
  const unpublish = (id: string, token = editor) => authPost(versionPath(id) + '/unpublish', token);
  const newVersion = async (courseId: string, sourceVersionId?: string) =>
    (await authPost(`${courses}/${courseId}/versions`).send({ sourceVersionId }).expect(201)).body.data;

  const phasedAcceptanceDraft = async (name: string, planOwner = editor) => {
    const position = randomUUID(), employeeId = randomUUID(), userId = randomUUID();
    const username = 'uat-' + userId;
    const [seed] = await db!.query("SELECT password_hash FROM users WHERE username='category-reader'");
    const [approver] = await db!.query("SELECT id FROM users WHERE username='plan-approver'");
    await db!.query('INSERT INTO positions (id,code,name) VALUES (?,?,?)', [position, position, name]);
    await db!.query('INSERT INTO users (id,username,display_name,password_hash) VALUES (?,?,?,?)',
      [userId, username, name, seed.password_hash]);
    await db!.query('INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES (?,?,?,?,?,?)',
      [employeeId, employeeId, name, userId, plannerDepartment, position]);
    const { accessToken } = await app!.get(EltdAuthService).login(employeeId, password);
    const { course } = await courseFixture(name);
    const { id: versionId } = await newVersion(course.id);
    const content = '验收冻结正文';
    await http().put(versionPath(versionId) + '/draft').set('Authorization', editor)
      .send({ revision: 1, title: name, content, summary: '', estimatedMinutes: 0, fileIds: [] }).expect(200);
    await publish(versionId).send({ revision: 2 }).expect(200);
    const templateFields = { name, positionId: null, description: '' };
    const { versionId: templateVersionId } = (await authPost('/api/v1/templates').send(templateFields).expect(201)).body.data;
    const templateUrl = '/api/v1/template-versions/' + templateVersionId;
    await http().put(templateUrl + '/draft').set('Authorization', editor)
      .send({ ...templateFields, revision: 1, stages: [{
        id: randomUUID(), title: '阅读', sortOrder: 1, suggestedDays: null,
        tasks: [{ id: randomUUID(), type: 'READ', courseVersionId: versionId, title: '阅读', sortOrder: 1 }],
      }] }).expect(200);
    await authPost(templateUrl + '/publish').send({ revision: 2 }).expect(200);
    const root = '/api/v1/training-plans';
    const { id } = (await authPost(root, planOwner).send({ name, mode: 'PHASED' }).expect(201)).body.data;
    const url = root + '/' + id;
    const selection = { mode: 'EXPLICIT', ids: [employeeId] };
    await http().put(url + '/draft').set('Authorization', planOwner)
      .send({ name, revision: 1, startAt: '2020-01-01T00:00:00Z', dueAt: new Date(Date.now() + 86400000).toISOString(),
        selection, templateVersionId, mentorId: null, approverId: approver.id, reviewGraceDays: 0 }).expect(200);
    const preview = async (revision: number, token = planOwner) =>
      (await authPost('/api/v1/employees/selection-preview', token).send({ planId: id, revision, selection }).expect(200)).body.data.previewId;
    return { id, url, versionId, employeeId, preview, learnerToken: 'Bearer ' + accessToken, content };
  };

  const writeGate = () => {
    let open!: () => void;
    const reached = new Promise<void>((resolve) => { open = resolve; });
    return { reached, open };
  };

  const racePlanWrites = async (
    firstRequest: request.Test,
    secondRequest: request.Test,
    secondToken: string,
    firstEntered: Promise<void>,
    releaseFirst: () => void,
  ) => {
    const auth = app!.get(EltdAuthService);
    const authenticate = auth.authenticatedUserId.bind(auth);
    const secondEntered = writeGate();
    const spy = jest.spyOn(auth, 'authenticatedUserId');
    const expectArrival = (response: Promise<request.Response>, reached: Promise<void>) =>
      Promise.race([reached, response.then(() => { throw new Error('请求提前返回，未进入预期的并发窗口'); })]);
    const first = firstRequest.then((response) => response);
    let second: Promise<request.Response> | undefined;
    try {
      await expectArrival(first, firstEntered);
      spy.mockImplementation(async (token, manager) => {
        const id = await authenticate(token, manager);
        // 写事务在预鉴权后竞争同一把组织写锁。
        if (token === secondToken && !manager.queryRunner) secondEntered.open();
        return id;
      });
      second = secondRequest.then((response) => response);
      await expectArrival(second, secondEntered.reached);
      releaseFirst();
      return await Promise.all([first, second]);
    } finally {
      releaseFirst();
      await Promise.allSettled(second ? [first, second] : [first]);
      spy.mockRestore();
    }
  };

  const finish = async (jobId: string, expected: string, token = editor, timeout = 12000) => {
    const stop = Date.now() + timeout;
    let last: unknown;
    while (Date.now() < stop) {
      const { body } = await authGet('/api/v1/jobs/' + jobId, token).expect(200);
      last = body.data;
      if (body.data.status === expected) return body.data;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`Job was not ${expected}: ${JSON.stringify(last)}`);
  };

  const approveAndPublish = async (url: string, revision: number, token = editor) => {
    const { body } = await authPost(url + '/approve', approverOnly).send({ revision }).expect(200);
    const { jobId } = (await authPost(url + '/publish', token).set('Idempotency-Key', randomUUID())
      .send({ revision: body.data.revision }).expect(202)).body.data;
    expect(await finish(jobId, 'SUCCEEDED', token)).toMatchObject({ expectedCount: 1, successCount: 1 });
    return jobId;
  };

  it('RBAC-04 allows shared content publishers to publish saved drafts without editing them', async () => {
    const { course } = await courseFixture('RBAC 作者与发布人分离');
    const version = await newVersion(course.id);
    const body = { revision: 1, title: '作者保存的草稿', content: '审核正文', summary: '', estimatedMinutes: 0, fileIds: [] };
    await http().put(versionPath(version.id) + '/draft').set('Authorization', editor).send(body).expect(200);
    await authGet(versionPath(version.id), publisherOnly).expect(200);
    await http().put(versionPath(version.id) + '/draft').set('Authorization', publisherOnly).send({ ...body, revision: 2 }).expect(403);
    await publish(version.id, draftManager).send({ revision: 2 }).expect(403);
    await publish(version.id, publisherOnly).send({ revision: 2 }).expect(200);

    const fields = { name: 'RBAC 模板编辑与发布分离', positionId: null, description: '' };
    const { versionId } = (await authPost('/api/v1/templates', templateManager).send(fields).expect(201)).body.data;
    const url = '/api/v1/template-versions/' + versionId;
    const draft = { ...fields, revision: 1, stages: [{
      id: randomUUID(), title: '阅读阶段', sortOrder: 1, suggestedDays: null,
      tasks: [{ id: randomUUID(), type: 'READ', courseVersionId: version.id, title: '阅读任务', sortOrder: 1 }],
    }] };
    await http().put(url + '/draft').set('Authorization', templateManager).send(draft).expect(200);
    await http().put(url + '/draft').set('Authorization', templatePublisher).send({ ...draft, revision: 2 }).expect(403);
    await authPost(url + '/publish', templateManager).send({ revision: 2 }).expect(403);
    await authPost(url + '/publish', templatePublisher).send({ revision: 2 }).expect(200);
    await unpublish(version.id, publisherOnly).send({ revision: 3, reason: '发布人下架' }).expect(200);
  });

  (redisTestUrl ? it : it.skip)('RBAC-02 executes phased training with seeded HR and limits approver job access', async () => {
    const [seed] = await db!.query("SELECT password_hash FROM users WHERE username='category-reader'");
    const userId = randomUUID(), grant = randomUUID(), username = 'rbac-seeded-hr';
    await db!.query('INSERT INTO users (id,username,display_name,password_hash) VALUES (?,?,?,?)',
      [userId, username, '预置培训管理员', seed.password_hash]);
    await db!.query('INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES (?,?,?,?,?,?)',
      [randomUUID(), username, '预置培训管理员', userId, operatorDepartment, operatorPosition]);
    await db!.query("INSERT INTO user_roles (id,user_id,role_id) SELECT ?,?,id FROM roles WHERE code='eltd:training-hr'", [grant, userId]);
    await db!.query("INSERT INTO role_scopes (id,user_role_id,scope_type,department_id) VALUES (?,?,'DEPARTMENT',?)",
      [randomUUID(), grant, plannerDepartment]);
    const { accessToken } = await app!.get(EltdAuthService).login(username, password);
    const hr = 'Bearer ' + accessToken;
    const draft = await phasedAcceptanceDraft('RBAC 预置 HR 阶段培养', hr);
    await authGet('/api/v1/templates', hr).expect(200);
    await authPost('/api/v1/templates', hr).send({ name: '默认 HR 不编辑公共模板', positionId: null, description: '' }).expect(403);
    await unpublish(draft.versionId, hr).send({ revision: 3, reason: '普通 HR 不得下架' }).expect(403);
    await authPost(draft.url + '/submit', hr).send({ revision: 2, previewId: await draft.preview(2) }).expect(200);
    const [rosterGrant] = await db!.query(`SELECT rp.role_id,rp.permission_id FROM role_permissions rp
      JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id
      WHERE r.code='eltd:training-hr' AND p.code='employee:read'`);
    await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [rosterGrant.role_id, rosterGrant.permission_id]);
    let jobId: string;
    try {
      // 冻结名单后的阶段发布按计划与下发范围校验，无需重新取得选人权。
      jobId = await approveAndPublish(draft.url, 3, hr);
    } finally {
      await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [rosterGrant.role_id, rosterGrant.permission_id]);
    }
    await authGet(draft.url, approverOnly).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      jobId: null, publishProgress: { status: 'SUCCEEDED', successCount: 1 },
      frozenTasks: [{ title: '阅读', type: 'READ', courseTitle: 'RBAC 预置 HR 阶段培养' }],
    }));
    await authGet('/api/v1/jobs/' + jobId, approverOnly).expect(404);
  }, 35_000);

  (redisTestUrl ? it : it.skip)('T19 serializes downlisting and freezing in both orders and publishes frozen content', async () => {
    if (!app!.getHttpServer().listening) await app!.listen(0, '127.0.0.1');
    const plans = app!.get(PlanService);
    const courseService = app!.get(EltdCourseService);
    for (const freezeFirst of [true, false]) {
      const draft = await phasedAcceptanceDraft(freezeFirst ? 'T19 先冻结' : 'T19 先下架');
      const previewId = await draft.preview(2);
      const submit = authPost(draft.url + '/submit').send({ revision: 2, previewId });
      const downlist = unpublish(draft.versionId).send({ revision: 3, reason: '资料更新' });
      const entered = writeGate(), release = writeGate();
      const pause = async () => {
        // 先进入的服务已经持有写锁，暂停到另一个 HTTP 请求完成预鉴权。
        entered.open();
        await release.reached;
      };
      const submitPlan = plans.submit.bind(plans);
      const downlistCourse = courseService.unpublish.bind(courseService);
      const spy = freezeFirst
        ? jest.spyOn(plans, 'submit').mockImplementationOnce(async (...args) => { await pause(); return submitPlan(...args); })
        : jest.spyOn(courseService, 'unpublish').mockImplementationOnce(async (...args) => { await pause(); return downlistCourse(...args); });
      try {
        if (!freezeFirst) {
          const [removed, rejected] = await racePlanWrites(downlist, submit, editor, entered.reached, release.open);
          expect(removed.body.data).toMatchObject({ status: 'UNPUBLISHED' });
          expect(rejected.status).toBe(409);
          expect(rejected.body.data.reason).toBe('RESOURCE_UNAVAILABLE');
          await authGet(draft.url).expect(200)
            .expect(({ body }) => expect(body.data).toMatchObject({ status: 'DRAFT', revision: 2, memberCount: 0 }));
          expect(await db!.query('SELECT id FROM plan_members WHERE plan_id=?', [draft.id])).toEqual([]);
          expect(await db!.query('SELECT id FROM plan_approvals WHERE plan_id=?', [draft.id])).toEqual([]);
          continue;
        }
        const [frozen, removed] = await racePlanWrites(submit, downlist, editor, entered.reached, release.open);
        expect(frozen.body.data).toMatchObject({ status: 'PENDING', revision: 3, memberCount: 1 });
        expect(removed.body.data).toMatchObject({ status: 'UNPUBLISHED' });
        await approveAndPublish(draft.url, 3);
        const tasks = await db!.query(`SELECT t.id,m.employee_id AS employeeId FROM learning_tasks t
          JOIN learning_instances i ON i.id=t.instance_id JOIN plan_members m ON m.id=i.plan_member_id
          WHERE m.plan_id=?`, [draft.id]);
        expect(tasks).toMatchObject([{ employeeId: draft.employeeId }]);
        await authGet('/api/v1/me/learning-tasks/' + tasks[0].id, draft.learnerToken).expect(200)
          .expect(({ body }) => expect(body.data.resource).toMatchObject({ content: draft.content }));
      } finally {
        spy.mockRestore();
      }
    }
  }, 35_000);

  (redisTestUrl ? it : it.skip)('T22 transfers a disabled owner’s pending plan before approval and rejects the old preview', async () => {
    if (!app!.getHttpServer().listening) await app!.listen(0, '127.0.0.1');
    const name = 'T22 待审负责人停用';
    const draft = await phasedAcceptanceDraft(name);
    const oldPreview = await draft.preview(2);
    const submit = (revision: number, previewId: string, token = editor) =>
      authPost(draft.url + '/submit', token).send({ revision, previewId });
    await submit(2, oldPreview).expect(200);
    const [owner] = await db!.query("SELECT id FROM users WHERE username='category-editor'");
    const [receiver] = await db!.query("SELECT id FROM users WHERE username='plan-takeover'");
    const members = () => db!.query('SELECT * FROM plan_members WHERE plan_id=? ORDER BY id', [draft.id]);
    const approvals = () => db!.query('SELECT * FROM plan_approvals WHERE plan_id=? ORDER BY id', [draft.id]);
    const frozenMembers = await members();
    const recordedApprovals = await approvals();
    expect(frozenMembers).toMatchObject([{ employee_id: draft.employeeId }]);
    expect(recordedApprovals).toMatchObject([{ action: 'SUBMIT', actor_id: owner.id }]);
    const plans = app!.get(PlanService);
    const transferOwner = plans.transferOwner.bind(plans);
    await db!.query("UPDATE users SET status='INACTIVE' WHERE id=?", [owner.id]);
    try {
      await authGet(draft.url).expect(401);
      await authGet('/api/v1/training-plans/transfer-candidates', transferOperator).query({ keyword: name }).expect(200)
        .expect(({ body }) => expect(body.data.items).toMatchObject([{ id: draft.id, status: 'PENDING' }]));
      const entered = writeGate(), release = writeGate();
      const transfer = authPost(draft.url + '/transfer-owner', transferOperator)
        .send({ revision: 3, newOwnerId: receiver.id, reason: '原负责人停用' });
      const approve = authPost(draft.url + '/approve', approverOnly).send({ revision: 3 });
      const spy = jest.spyOn(plans, 'transferOwner').mockImplementationOnce(async (...args) => {
        entered.open();
        await release.reached;
        return transferOwner(...args);
      });
      try {
        const [moved, stale] = await racePlanWrites(transfer, approve, approverOnly, entered.reached, release.open);
        expect(moved.body.data).toMatchObject({ ownerId: receiver.id, status: 'PENDING', revision: 4 });
        expect(stale.status).toBe(409);
        expect(stale.body.data.reason).toBe('VERSION_CONFLICT');
      } finally { spy.mockRestore(); }
      expect(await members()).toEqual(frozenMembers);
      expect(await approvals()).toEqual(recordedApprovals);
      expect(await db!.query("SELECT actor_id FROM audit_logs WHERE resource_id=? AND action='TRAINING_PLAN_TRANSFER_OWNER'",
        [draft.id])).toEqual([{ actor_id: receiver.id }]);
      expect(await db!.query('SELECT id FROM async_jobs WHERE plan_id=?', [draft.id])).toEqual([]);
    } finally {
      await db!.query("UPDATE users SET status='ACTIVE' WHERE id=?", [owner.id]);
    }
    await authPost(draft.url + '/withdraw').send({ revision: 4, reason: '原负责人尝试撤回' }).expect(403);
    await authPost(draft.url + '/withdraw', transferOperator).send({ revision: 4, reason: '接管后重新确认名单' }).expect(200);
    await submit(5, oldPreview, transferOperator).expect(409)
      .expect(({ body }) => expect(body.data.reason).toBe('PREVIEW_EXPIRED'));
    await submit(5, await draft.preview(5, transferOperator), transferOperator).expect(200);
    const jobId = await approveAndPublish(draft.url, 6, transferOperator);
    expect(await db!.query('SELECT requester_id FROM async_jobs WHERE id=?', [jobId])).toEqual([{ requester_id: receiver.id }]);
  }, 35_000);

  it('executes private staged learning, preserves evidence, enforces review windows, and archives both results', async () => {
    const [planOwner] = await db!.query("SELECT id FROM users WHERE username='category-editor'");
    const [reviewer] = await db!.query("SELECT id FROM users WHERE username='learning-mentor'");
    const [replacementMentor] = await db!.query("SELECT id FROM users WHERE username='learning-next-mentor'");
    const [approver] = await db!.query("SELECT id FROM users WHERE username='plan-approver'");
    const position = randomUUID();
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'learning-position','学习岗位')", [position]);
    const learners: { id: string; userId: string; member: string; instance: string; read: string; practice: string }[] = [];
    const { course } = await courseFixture('学习版本');
    const resource = await newVersion(course.id);
    await http().put(versionPath(resource.id) + '/draft').set('Authorization', editor)
      .send({ revision: 1, title: '学习版本', summary: '', content: '# 固定正文', estimatedMinutes: 2, fileIds: [] }).expect(200);
    await publish(resource.id).send({ revision: 2 }).expect(200);
    const template = (await authPost('/api/v1/templates').send({ name: '学习模板', positionId: null, description: '' }).expect(201)).body.data;
    const readNode = randomUUID(), practiceNode = randomUUID();
    const draft = '/api/v1/template-versions/' + template.versionId;
    await http().put(draft + '/draft').set('Authorization', editor).send({ revision: 1, name: '学习模板', positionId: null, description: '',
      stages: [{ id: randomUUID(), title: '阅读阶段', sortOrder: 1, suggestedDays: null, tasks: [
        { id: readNode, title: '阅读要求', sortOrder: 1, type: 'READ', courseVersionId: resource.id },
      ] }, { id: randomUUID(), title: '实践阶段', sortOrder: 2, suggestedDays: null, tasks: [
        { id: practiceNode, title: '交付练习', sortOrder: 1, type: 'PRACTICE', instructions: '描述结果', acceptanceCriteria: '可以复核' },
      ] }],
    }).expect(200);
    await authPost(draft + '/publish').send({ revision: 2 }).expect(200);
    const planId = randomUUID();
    await db!.query(`INSERT INTO training_plans
      (id,name,mode,template_version_id,draft_config,created_by,owner_id,approver_id,mentor_id,start_at,due_at,review_until,status,revision,submitted_revision,activated_at)
      VALUES (?,'学习验收','PHASED',?,JSON_OBJECT(),?,?,?,?,UTC_TIMESTAMP(3)-INTERVAL 2 DAY,UTC_TIMESTAMP(3)+INTERVAL 1 DAY,
        UTC_TIMESTAMP(3)+INTERVAL 2 DAY,'ACTIVE',5,2,UTC_TIMESTAMP(3)-INTERVAL 1 DAY)`,
    [planId, template.versionId, planOwner.id, planOwner.id, approver.id, reviewer.id]);
    for (const username of ['learning-a', 'learning-b']) {
      const [{ id, userId }] = await db!.query('SELECT id,user_id AS userId FROM employees WHERE employee_no=?', [username]);
      const member = randomUUID(), instance = randomUUID(), read = randomUUID(), practice = randomUUID();
      await db!.query('UPDATE employees SET dept_id=?,position_id=? WHERE id=?', [plannerDepartment, position, id]);
      await db!.query(`INSERT INTO plan_members (id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot,mentor_user_id)
        VALUES (?,?,?,?,'测试部门',?,?)`, [member, planId, id, plannerDepartment, position, reviewer.id]);
      await db!.query('INSERT INTO learning_instances (id,plan_member_id,total_count) VALUES (?,?,2)', [instance, member]);
      await db!.query('INSERT INTO learning_tasks (id,instance_id,template_task_id,stage_order,task_order,status) VALUES (?,?,?,1,1,\'READY\'),(?,?,?,2,1,\'LOCKED\')',
        [read, instance, readNode, practice, instance, practiceNode]);
      learners.push({ id, userId, member, instance, read, practice });
    }
    const [a, b] = learners;
    const learnerPlans = (token = learnerA) => authGet('/api/v1/me/training-plans', token);
    await learnerPlans().query({ page: 2, pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ items: [], nextTask: { id: a.read, planId, type: 'READ' } }));
    await learnerPlans(learnerB).expect(200)
      .expect(({ body }) => expect(body.data.nextTask.id).toBe(b.read));
    await learnerPlans(reader).expect(200).expect(({ body }) => expect(body.data.nextTask).toBeNull());
    const [{ dueAt }] = await db!.query('SELECT due_at AS dueAt FROM training_plans WHERE id=?', [planId]);
    const noticeAt = dueAt.getTime() - 86_400_000;
    const listClock = jest.spyOn(app!.get(LearningService) as unknown as { now(): Promise<Date> }, 'now');
    try {
      listClock.mockResolvedValue(new Date(noticeAt - 1));
      await learnerPlans().expect(200).expect(({ body }) => expect(body.data).toMatchObject({
        nextTask: { id: a.read, dueSoon: false }, nextBoundaryAt: new Date(noticeAt).toISOString(),
      }));
      listClock.mockResolvedValue(new Date(noticeAt));
      await learnerPlans().expect(200).expect(({ body }) => expect(body.data).toMatchObject({
        nextTask: { id: a.read, dueSoon: true }, nextBoundaryAt: dueAt.toISOString(),
      }));
      listClock.mockResolvedValue(dueAt);
      await learnerPlans().expect(200).expect(({ body }) => expect(body.data.nextTask).toBeNull());
    } finally { listClock.mockRestore(); }
    const draftPlan = (await authPost('/api/v1/training-plans').send({ name: '导师资格校验', mode: 'PHASED' }).expect(201)).body.data;
    expect(draftPlan.expectedTaskCount).toBeNull();
    const draftPath = '/api/v1/training-plans/' + draftPlan.id;
    const selection = { mode: 'EXPLICIT', ids: [a.id, b.id] };
    await http().put(draftPath + '/draft').set('Authorization', editor).send({ revision: 1, name: draftPlan.name,
      startAt: '2020-01-01T00:00:00Z', dueAt: new Date(Date.now() + 86400000).toISOString(), selection,
      templateVersionId: template.versionId, approverId: approver.id, mentorId: reviewer.id, reviewGraceDays: 3 }).expect(200);
    const preview = (await authPost('/api/v1/employees/selection-preview')
      .send({ planId: draftPlan.id, revision: 2, selection }).expect(200)).body.data;
    const submitWithMentor = () => authPost(draftPath + '/submit').send({ revision: 2, previewId: preview.previewId });
    const setMentorInactive = () => db!.query("UPDATE employees SET status='INACTIVE' WHERE user_id=?", [reviewer.id]);
    const removeMentorEmployee = () => db!.query("UPDATE employees SET status='ACTIVE' WHERE user_id=?", [reviewer.id]);
    await setMentorInactive();
    try {
      await authGet(draftPath + '/assignee-options').query({ kind: 'MENTOR', keyword: 'learning-mentor' }).expect(200)
        .expect(({ body }) => expect(body.data.items).toEqual([]));
      await submitWithMentor().expect(422);
    } finally { await removeMentorEmployee(); }
    await submitWithMentor().expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'PENDING', memberCount: 2, expectedTaskCount: 4 }));
    await authGet(draftPath, approverOnly).expect(200)
      .expect(({ body }) => expect(body.data.expectedTaskCount).toBe(4));
    await authPost(draftPath + '/approve', approverOnly).send({ revision: 3 }).expect(200);
    if (redisTestUrl) {
      await setMentorInactive();
      try {
        await authPost(draftPath + '/publish').set('Idempotency-Key', randomUUID()).send({ revision: 4 }).expect(422);
        await authGet(draftPath).expect(200).expect(({ body }) => expect(body.data.status).toBe('APPROVED'));
        expect(await db!.query('SELECT id FROM async_jobs WHERE plan_id=?', [draftPlan.id])).toEqual([]);
      } finally { await removeMentorEmployee(); }
    }
    const task = (id: string) => '/api/v1/me/learning-tasks/' + id;
    const plan = '/api/v1/me/training-plans/' + planId;
    const analyticsPath = '/api/v1/analytics/training';
    const statistics = (token = statisticsReader, deptId?: string) => authGet(analyticsPath, token).query({ planId, deptId });
    const analyticsMembers = (metric: string, token = statisticsReader) => authGet(analyticsPath + '/members', token).query({ planId, metric });
    const ownProfile = '/api/v1/me/training-profile';
    const employeeProfile = (id: string) => '/api/v1/employees/' + id + '/training-profile';
    const evidencePath = '/plans/' + planId + '/tasks';
    let planRevision = 5;
    const planPath = '/api/v1/training-plans/' + planId;
    const workbench = (token: string, query: { planId: string; deptId?: string } = { planId }) =>
      authGet('/api/v1/workbench/todos', token).query(query);
    const close = () => authPost(planPath + '/close').send({ revision: planRevision });
    const assign = (id: string, revision: number, mentorUserId = replacementMentor.id, token = mentorOperator) =>
      authPost(planPath + '/members/' + id + '/reassign-mentor', token).send({ revision, mentorUserId, reason: '原导师无法继续审核' });
    const replacementOptions = (id: string) => authGet(planPath + '/members/' + id + '/mentor-options', mentorOperator);
    const assignments = '/api/v1/training-plans/mentor-assignments';
    await authGet(plan, learnerA).expect(200).expect(({ body }) => expect(body.data.stages).toHaveLength(2));
    await statistics(profileReader).expect(403);
    await analyticsMembers('invalid').expect(422);
    await statistics().expect(200).expect(({ body }) => expect(body.data).toMatchObject({ asOf: expect.any(String),
      overall: { memberCount: 2, graduatedCount: 0, completionRate: 0, overdueCount: 0, notGraduatedCount: 0 },
      rows: [{ deptSnapshotId: plannerDepartment, deptSnapshotName: '测试部门', memberCount: 2 }],
    }));
    await analyticsMembers('ALL').query({ page: 2, pageSize: 1 }).expect(200)
      .expect(({ body }) => {
        expect(body.data).toMatchObject({ total: 2, page: 2, items: [{ memberState: 'IN_PROGRESS' }] });
        expect(body.data.items).toHaveLength(1);
      });
    // 历史部门标签有变化时，仍按稳定的冻结部门 ID 合并人数。
    await db!.query("UPDATE plan_members SET dept_snapshot_name='旧部门名称' WHERE id=?", [a.member]);
    try {
      await statistics().expect(200).expect(({ body }) => expect(body.data.rows).toMatchObject([
        { deptSnapshotId: plannerDepartment, memberCount: 2 },
      ]));
    } finally { await db!.query("UPDATE plan_members SET dept_snapshot_name='测试部门' WHERE id=?", [a.member]); }
    await authGet(analyticsPath + '/plan-options', scopedStatisticsReader).query({ keyword: '验收', pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 1, items: [{ id: planId, name: '学习验收' }] }));
    await authGet(ownProfile, learnerA).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      employeeId: a.id, employeeName: 'learning-a', total: 1,
      items: [{ plan: { id: planId, mode: 'PHASED', status: 'ACTIVE', outcome: null }, completedTags: [], evidenceTaskIds: [] }],
    }));
    await authGet(ownProfile, reader).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
    await authGet(employeeProfile(a.id), rosterReader).expect(403);
    await authGet(employeeProfile(a.id), mentor).expect(403);
    await authGet(employeeProfile(a.id) + evidencePath, profileReader).query({ page: 2, pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 2, page: 2, items: [{ id: a.practice, submissionCount: 0 }] }));
    await authGet(task(a.read), learnerB).expect(404);
    await db!.query('UPDATE training_plans SET start_at=UTC_TIMESTAMP(3)+INTERVAL 1 MINUTE WHERE id=?', [planId]);
    await learnerPlans().expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      nextTask: null, nextBoundaryAt: expect.any(String),
    }));
    await authGet(task(a.read), learnerA).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ displayStatus: 'LOCKED', resource: null }));
    await authPost(task(a.read) + '/start', learnerA).send({ revision: 1 }).expect(409);
    await db!.query('UPDATE training_plans SET start_at=UTC_TIMESTAMP(3)-INTERVAL 2 DAY WHERE id=?', [planId]);
    await authGet(task(a.practice), learnerA).expect(200).expect(({ body }) => {
      expect(body.data).toMatchObject({ displayStatus: 'LOCKED', practice: null, allowedCommands: [] });
    });
    await unpublish(resource.id).send({ revision: 3, reason: '下架供历史培训继续使用' }).expect(200);
    await authGet(task(a.read), learnerA).expect(200).expect(({ body }) => expect(body.data.resource.content).toBe('# 固定正文'));
    await authPost(task(a.read) + '/start', learnerA).send({ revision: 1 }).expect(200);
    const readKey = randomUUID();
    const complete = () => authPost(task(a.read) + '/complete', learnerA).set('Idempotency-Key', readKey).send({ revision: 2 });
    await complete().expect(200);
    await complete().expect(200);
    await learnerPlans().expect(200)
      .expect(({ body }) => expect(body.data.nextTask).toMatchObject({ id: a.practice, planId, type: 'PRACTICE' }));
    await authPost(task(a.practice) + '/start', learnerA).send({ revision: 2 }).expect(200);
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
    const attachment = (await authPost('/api/v1/files', learnerA).field('purpose', 'PRACTICE_ATTACHMENT')
      .attach('file', pdf, { filename: 'evidence.pdf', contentType: 'application/pdf' }).expect(201)).body.data;
    await authGet('/api/v1/files/' + attachment.id, learnerB).expect(404);
    const key = randomUUID();
    const submit = (revision: number, submitKey: string) => authPost(task(a.practice) + '/submissions', learnerA)
      .set('Idempotency-Key', submitKey).send({ revision, content: '实践结果与记录', attachmentId: attachment.id });
    const first = (await submit(3, key).expect(201)).body.data;
    await learnerPlans().expect(200).expect(({ body }) => expect(body.data.nextTask).toBeNull());
    await submit(3, key).expect(200).expect(({ body }) => expect(body.data.id).toBe(first.id));
    await authGet('/api/v1/files/' + attachment.id + '/download', mentor).expect(200);
    await authGet(task(a.practice) + '/submissions', learnerA).query({ pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 1, items: [{ id: first.id }] }));
    const review = (id: string, revision: number, decision: 'APPROVE' | 'RETURN',
      reason: string | null = decision === 'RETURN' ? '请补充步骤' : null, token = mentor) =>
      authPost('/api/v1/submissions/' + id + '/review', token).send({ revision, decision, reason });
    await authGet('/api/v1/reviews', mentor).expect(200).expect(({ body }) => expect(body.data.items[0].submissionId).toBe(first.id));
    const options = '/api/v1/reviews/plan-options';
    await authGet(options, mentor).query({ keyword: '验收', pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toEqual({ items: [{ id: planId, name: '学习验收' }], total: 1, page: 1, pageSize: 1 }));
    await authGet(options, mentor).query({ keyword: '%_' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ items: [], total: 0 }));
    await authGet(options, learnerA).expect(403);
    const outside = randomUUID();
    await db!.query("INSERT INTO departments (id,name) VALUES (?,'导师权限外部门')", [outside]);
    await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [outside, a.id]);
    try {
      await authGet(options, mentor).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ items: [], total: 0 }));
      await authGet(assignments, mentorOperator).query({ planId }).expect(200)
        .expect(({ body }) => expect(body.data).toMatchObject({ total: 1, items: [{ id: b.member }] }));
      await replacementOptions(a.member).expect(403);
      await assign(a.member, 5).expect(403);
    } finally { await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [plannerDepartment, a.id]); }
    await authGet('/api/v1/reviews', mentor).query({ planId: randomUUID() }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ items: [], total: 0 }));
    await authGet(assignments, editor).expect(403);
    await authGet(planPath, mentorOperator).expect(404);
    await replacementOptions(a.member).query({ keyword: 'next-mentor' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([{ id: replacementMentor.id, displayName: 'learning-next-mentor' }]));
    await replacementOptions(a.member).query({ keyword: 'learning-mentor' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
    await assign(a.member, 5, a.userId).expect(422);
    await assign(a.member, 5, approver.id).expect(422);
    await assign(a.member, 4).expect(409).expect(({ body }) => expect(body.data.reason).toBe('VERSION_CONFLICT'));
    await db!.query('UPDATE training_plans SET revision=4294967294 WHERE id=?', [planId]);
    try {
      await assign(a.member, 4294967294).expect(409);
      await authGet(assignments, mentorOperator).query({ planId }).expect(200).expect(({ body }) => expect(body.data.total).toBe(0));
    } finally {
      await db!.query('UPDATE training_plans SET revision=5 WHERE id=?', [planId]);
    }
    await review(first.id, 4, 'RETURN', null).expect(422);
    await review(first.id, 4, 'RETURN').expect(200);
    await authGet(options, mentor).expect(200)
      .expect(({ body }) => expect(body.data.items).toContainEqual({ id: planId, name: '学习验收' }));
    const second = (await submit(5, randomUUID()).expect(201)).body.data;
    await review(first.id, 6, 'APPROVE').expect(409);
    const learning = app!.get(LearningService);
    const [{ learningCutoff }]: { learningCutoff: Date }[] = await db!.query('SELECT due_at AS learningCutoff FROM training_plans WHERE id=?', [planId]);
    const learningClock = jest.spyOn(learning as unknown as { now(): Promise<Date> }, 'now');
    const rollbackBoundaryProbe = new Error('回滚截止前的成功探测');
    try {
      learningClock.mockResolvedValue(new Date(learningCutoff.getTime() - 1));
      // 真实写命令在截止前一毫秒必须成功。回滚探测，保留后续用例需要的修订与学习状态。
      await expect(db!.transaction('READ COMMITTED', async (tx) => {
        const result = await learning.start(new OrganizationAccess(tx, b.userId), b.read, { revision: 1 }, randomUUID());
        expect(result).toMatchObject({ status: 'IN_PROGRESS', revision: 2 });
        throw rollbackBoundaryProbe;
      })).rejects.toBe(rollbackBoundaryProbe);
      for (const offset of [0, 1]) {
        learningClock.mockResolvedValue(new Date(learningCutoff.getTime() + offset));
        await authGet(task(b.read), learnerB).expect(200)
          .expect(({ body }) => expect(body.data.allowedCommands).toEqual([]));
        await authPost(task(b.read) + '/start', learnerB).send({ revision: 1 }).expect(409)
          .expect(({ body }) => expect(body.data.reason).toBe('TRAINING_WINDOW_CLOSED'));
      }
    } finally { learningClock.mockRestore(); }
    await authPost(task(b.read) + '/start', learnerB).send({ revision: 1 }).expect(200);
    await authPost(task(b.read) + '/complete', learnerB).set('Idempotency-Key', randomUUID()).send({ revision: 2 }).expect(200);
    await authPost(task(b.practice) + '/start', learnerB).send({ revision: 2 }).expect(200);
    const uploadEvidence = async (name: string) => (await authPost('/api/v1/files', learnerB).field('purpose', 'PRACTICE_ATTACHMENT')
      .attach('file', pdf, { filename: name, contentType: 'application/pdf' }).expect(201)).body.data;
    const previousFile = await uploadEvidence('reviewed.pdf');
    const pendingFile = await uploadEvidence('pending.pdf');
    const previousSubmission = (await authPost(task(b.practice) + '/submissions', learnerB).set('Idempotency-Key', randomUUID())
      .send({ revision: 3, content: '原导师已处理的提交', attachmentId: previousFile.id }).expect(201)).body.data;
    await review(previousSubmission.id, 4, 'RETURN').expect(200);
    const pending = (await authPost(task(b.practice) + '/submissions', learnerB).set('Idempotency-Key', randomUUID())
      .send({ revision: 5, content: '需在截止前审核的提交', attachmentId: pendingFile.id }).expect(201)).body.data;
    await close().expect(409);
    await db!.query('UPDATE training_plans SET due_at=UTC_TIMESTAMP(3)-INTERVAL 1 SECOND WHERE id=?', [planId]);
    await db!.query('UPDATE practice_submissions SET submitted_at=UTC_TIMESTAMP(3)-INTERVAL 20 SECOND WHERE id IN (?)',
      [[first.id, second.id, previousSubmission.id, pending.id]]);
    await authPost(task(b.read) + '/start', learnerB).send({ revision: 1 }).expect(409)
      .expect(({ body }) => expect(body.data.reason).toBe('TRAINING_WINDOW_CLOSED'));
    const [assignment, decision] = await Promise.all([assign(a.member, planRevision), review(second.id, 6, 'APPROVE')]);
    if (assignment.status === 200) {
      expect(decision.status).toBe(404);
      planRevision = assignment.body.data.revision;
      await review(second.id, 6, 'APPROVE', null, nextMentor).expect(200);
    } else {
      expect([assignment.status, decision.status]).toEqual([409, 200]);
    }
    await assign(a.member, planRevision).expect(409);
    await authGet(plan, learnerA).expect(200).expect(({ body }) => expect(body.data.outcome).toBe('GRADUATED'));
    const reassigned = (await assign(b.member, planRevision).expect(200)).body;
    planRevision++;
    expect(reassigned.data).toEqual({ id: planId, memberId: b.member, revision: planRevision, mentorUserId: replacementMentor.id });
    await statistics().expect(200).expect(({ body }) => expect(body.data.overall).toMatchObject({
      memberCount: 2, graduatedCount: 1, completionRate: 0.5, overdueCount: 1, overdueReviewOpenCount: 1, overdueAwaitingArchiveCount: 0,
    }));
    await analyticsMembers('OVERDUE_REVIEW_OPEN').expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      total: 1, items: [{ employeeId: b.id, memberState: 'OVERDUE_REVIEW_OPEN', completedCount: 1, totalCount: 2 }],
    }));
    await authGet('/api/v1/reviews', mentor).query({ group: 'RETURNED', planId }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ submissionId: previousSubmission.id, allowedCommands: [] }),
      ])));
    // 排除另一名员工后，原导师的计划筛选只能通过本人已审核的提交命中。
    await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [outside, a.id]);
    try {
      await authGet(options, mentor).query({ keyword: '验收' }).expect(200)
        .expect(({ body }) => expect(body.data.items).toEqual([{ id: planId, name: '学习验收' }]));
    } finally { await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [plannerDepartment, a.id]); }
    await authGet('/api/v1/submissions/' + previousSubmission.id, mentor).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      review: { reviewerId: reviewer.id, decision: 'RETURN' }, attachment: { id: previousFile.id }, allowedCommands: [],
    }));
    await authGet('/api/v1/submissions/' + pending.id, mentor).expect(404);
    await authGet('/api/v1/submissions/' + pending.id, nextMentor).expect(200);
    await authGet('/api/v1/files/' + previousFile.id + '/download', mentor).expect(200);
    await authGet('/api/v1/files/' + pendingFile.id + '/download', mentor).expect(404);
    await authGet('/api/v1/files/' + pendingFile.id + '/download', nextMentor).expect(200);
    const archivedSubmissions = employeeProfile(b.id) + evidencePath + '/' + b.practice + '/submissions';
    await authGet(archivedSubmissions, profileReader).query({ page: 2, pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 2, items: [{ id: previousSubmission.id,
        review: { reviewerId: reviewer.id, reviewerName: 'learning-mentor', decision: 'RETURN' }, attachment: { id: previousFile.id } }] }));
    await authGet(ownProfile + evidencePath + '/' + b.practice + '/submissions', learnerA).expect(404);
    await authGet('/api/v1/files/' + previousFile.id + '/download', profileReader).expect(200);
    await authGet('/api/v1/files/' + previousFile.id + '/download', rosterReader).expect(404);
    await review(previousSubmission.id, 6, 'APPROVE').expect(404);
    await review(pending.id, 6, 'APPROVE').expect(404);
    await workbench(reader).expect(403);
    await workbench(nextMentor).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      asOf: expect.any(String), pendingApprovals: 0, pendingReviews: 1, expiredReviews: 0, pendingClosures: 0,
    }));
    await workbench(mentor).expect(200).expect(({ body }) => expect(body.data.pendingReviews).toBe(0));
    await workbench(editor).expect(200).expect(({ body }) => expect(body.data.pendingClosures).toBe(0));
    await authGet('/api/v1/workbench/closures', nextMentor).expect(403);
    await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [outside, b.id]);
    try {
      await statistics(scopedStatisticsReader, plannerDepartment).expect(200)
        .expect(({ body }) => expect(body.data.overall).toMatchObject({ memberCount: 1, graduatedCount: 1, completionRate: 1, overdueCount: 0 }));
      await analyticsMembers('OVERDUE', scopedStatisticsReader).expect(200).expect(({ body }) => expect(body.data.total).toBe(0));
      await statistics(statisticsReader, plannerDepartment).expect(200)
        .expect(({ body }) => expect(body.data.rows).toMatchObject([{ deptSnapshotId: plannerDepartment, memberCount: 2 }]));
      await authGet(employeeProfile(b.id), profileReader).expect(403);
      await authGet(archivedSubmissions, profileReader).expect(403);
      await authGet('/api/v1/files/' + previousFile.id + '/download', profileReader).expect(404);
      await workbench(nextMentor).expect(200).expect(({ body }) => expect(body.data.pendingReviews).toBe(0));
      await authGet('/api/v1/submissions/' + previousSubmission.id, mentor).expect(403);
      await authGet('/api/v1/files/' + previousFile.id + '/download', mentor).expect(404);
      await authGet('/api/v1/reviews', mentor).query({ group: 'RETURNED', planId }).expect(200)
        .expect(({ body }) => expect(body.data.items.some(({ submissionId }: { submissionId: string }) => submissionId === previousSubmission.id)).toBe(false));
    } finally { await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [plannerDepartment, b.id]); }
    await authGet('/api/v1/reviews', nextMentor).query({ group: 'PENDING', planId }).expect(200)
      .expect(({ body }) => expect(body.data.items).toMatchObject([{ submissionId: pending.id, allowedCommands: ['REVIEW'] }]));
    const [evidence] = await db!.query('SELECT reviewer_id AS reviewerId,decision FROM practice_reviews WHERE submission_id=?', [first.id]);
    expect(evidence).toEqual({ reviewerId: reviewer.id, decision: 'RETURN' });
    const [audit] = await db!.query('SELECT safe_detail AS detail FROM audit_logs WHERE request_id=? AND resource_id=?', [reassigned.requestId, b.member]);
    expect(audit.detail).toEqual({ planId, previousMentorId: reviewer.id, newMentorId: replacementMentor.id, reason: '原导师无法继续审核' });
    await db!.query('UPDATE training_plans SET review_until=UTC_TIMESTAMP(3) WHERE id=?', [planId]);
    await statistics().expect(200).expect(({ body }) => expect(body.data.overall).toMatchObject({ overdueReviewOpenCount: 0, overdueAwaitingArchiveCount: 1 }));
    await analyticsMembers('OVERDUE_AWAITING_ARCHIVE').expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      total: 1, items: [{ employeeId: b.id, memberState: 'OVERDUE_AWAITING_ARCHIVE' }],
    }));
    await assign(b.member, planRevision, reviewer.id).expect(409).expect(({ body }) => expect(body.data.reason).toBe('REVIEW_WINDOW_CLOSED'));
    await workbench(nextMentor).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ pendingReviews: 0, expiredReviews: 1, pendingClosures: 0 }));
    await workbench(editor).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ pendingReviews: 0, expiredReviews: 1, pendingClosures: 1 }));
    await workbench(editor, { planId, deptId: outside }).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ expiredReviews: 0, pendingClosures: 0 }));
    await authGet('/api/v1/workbench/expired-reviews', editor).query({ planId, deptId: plannerDepartment }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 1, items: [{ id: pending.id, canReadPlan: true, canReadSubmission: false }] }));
    await authGet('/api/v1/workbench/expired-reviews', nextMentor).query({ planId }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 1, items: [{ id: pending.id, canReadPlan: false, canReadSubmission: true }] }));
    await authGet('/api/v1/workbench/closures', editor).query({ planId }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 1, items: [{ id: planId }] }));
    await authGet('/api/v1/reviews', mentor).query({ group: 'PENDING', planId }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
    await authGet('/api/v1/reviews', nextMentor).query({ group: 'EXPIRED', planId }).expect(200)
      .expect(({ body }) => expect(body.data.items[0]).toMatchObject({ submissionId: pending.id, allowedCommands: [] }));
    await authGet(task(b.practice), learnerB).expect(200)
      .expect(({ body }) => expect(body.data.displayStatus).toBe('REVIEW_EXPIRED_PENDING_ARCHIVE'));
    const [{ cutoff }]: { cutoff: Date }[] = await db!.query('SELECT review_until AS cutoff FROM training_plans WHERE id=?', [planId]);
    const fixedClock = jest.spyOn(learning as unknown as { now(): Promise<Date> }, 'now');
    try {
      fixedClock.mockResolvedValue(new Date(cutoff.getTime() - 1));
      await workbench(nextMentor).expect(200).expect(({ body }) => expect(body.data.pendingReviews).toBe(1));
      await expect(db!.transaction('READ COMMITTED', async (tx) => {
        const result = await learning.review(new OrganizationAccess(tx, replacementMentor.id), pending.id,
          { revision: 6, decision: 'APPROVE' }, randomUUID());
        expect(result.review?.decision).toBe('APPROVE');
        throw rollbackBoundaryProbe;
      })).rejects.toBe(rollbackBoundaryProbe);
      for (const offset of [0, 1]) {
        fixedClock.mockResolvedValue(new Date(cutoff.getTime() + offset));
        await workbench(nextMentor).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ pendingReviews: 0, expiredReviews: 1 }));
        await review(pending.id, 6, 'APPROVE', null, nextMentor).expect(409)
          .expect(({ body }) => expect(body.data.reason).toBe('REVIEW_WINDOW_CLOSED'));
      }
    } finally { fixedClock.mockRestore(); }
    const assertExport = async (metric: string, label: string) => {
      const endpoint = '/api/v1/jobs/result-export';
      const { body } = await authPost(endpoint, scopedResultExporter).set('Idempotency-Key', randomUUID())
        .send({ filter: { planId, metric } }).expect(202);
      for (let spin = 0; spin < 80; spin++) {
        const { body: response } = await authGet(endpoint + '/' + body.data.jobId, scopedResultExporter).expect(200);
        const { status, successCount, resultFileId, failureReason } = response.data;
        if (status === 'FAILED') throw new Error('验收导出失败 ' + failureReason);
        if (status === 'SUCCEEDED') {
          expect(successCount).toBe(1);
          await authGet('/api/v1/files/' + resultFileId + '/download', scopedResultExporter).expect(200)
            .expect(({ body }) => expect((body as Buffer).toString('utf8')).toContain(label));
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('等待验收导出超时');
    };
    if (redisTestUrl) await assertExport('OVERDUE_AWAITING_ARCHIVE', '逾期 · 待归档');
    const [closed, lateReview] = await Promise.all([close(), review(pending.id, 6, 'APPROVE', null, nextMentor)]);
    expect(closed.status).toBe(200);
    expect(lateReview.status).toBe(409);
    await statistics().expect(200).expect(({ body }) => expect(body.data.overall).toMatchObject({
      memberCount: 2, graduatedCount: 1, completionRate: 0.5, overdueCount: 0, notGraduatedCount: 1,
    }));
    await analyticsMembers('NOT_GRADUATED').expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      total: 1, items: [{ employeeId: b.id, memberState: 'NOT_GRADUATED' }],
    }));
    if (redisTestUrl) await assertExport('NOT_GRADUATED', '已归档未结业');
    await authGet(ownProfile, learnerA).expect(200).expect(({ body }) => expect(body.data.items).toMatchObject([{
      plan: { id: planId, status: 'CLOSED', outcome: 'GRADUATED' }, recordedAt: expect.any(String),
      completedTags: ['learning-position', '学习版本'], evidenceTaskIds: [a.read, a.practice],
    }]));
    await authGet(employeeProfile(b.id), profileReader).expect(200).expect(({ body }) => expect(body.data.items).toMatchObject([{
      plan: { id: planId, status: 'CLOSED', outcome: 'NOT_GRADUATED' }, completedTags: [], evidenceTaskIds: [b.read],
    }]));
    // 模拟旧数据修整影响实例和任务状态，已经生成的结业记录仍应给出原进度和证据。
    const [completedTask] = await db!.query('SELECT completed_at AS completedAt FROM learning_tasks WHERE id=?', [a.read]);
    const [completedInstance] = await db!.query('SELECT completed_at AS completedAt FROM learning_instances WHERE id=?', [a.instance]);
    const [originalResult] = await db!.query('SELECT evidence_summary AS summary FROM training_results WHERE instance_id=?', [a.instance]);
    try {
      await db!.query("UPDATE learning_tasks SET status='IN_PROGRESS',completed_at=NULL WHERE id=?", [a.read]);
      await db!.query("UPDATE learning_instances SET status='IN_PROGRESS',completed_count=1,completed_at=NULL WHERE id=?", [a.instance]);
      await authGet(ownProfile, learnerA).expect(200).expect(({ body }) => expect(body.data.items).toMatchObject([{
        plan: { outcome: 'GRADUATED', completedCount: 2, totalCount: 2 }, completedTags: ['learning-position', '学习版本'],
        evidenceTaskIds: [a.read, a.practice],
      }]));
      await authGet(ownProfile + evidencePath, learnerA).query({ pageSize: 1 }).expect(200)
        .expect(({ body }) => expect(body.data.items).toMatchObject([{ id: a.read, status: 'DONE' }]));
      await analyticsMembers('GRADUATED').expect(200).expect(({ body }) => expect(body.data.items).toMatchObject([
        { employeeId: a.id, completedCount: 2, totalCount: 2 },
      ]));
      // 历史 JSON 可能含字符串或错配计数，两端应使用相同实例进度兜底。
      await db!.query(`UPDATE training_results SET evidence_summary=JSON_SET(evidence_summary,'$.completedCount','9','$.totalCount',9)
        WHERE instance_id=?`, [a.instance]);
      await analyticsMembers('GRADUATED').expect(200).expect(({ body }) => {
        expect(body.data.items).toMatchObject([{ employeeId: a.id, completedCount: 1, totalCount: 2 }]);
        expect(body.data.items[0]).not.toHaveProperty('evidenceSummary');
      });
      await authGet(ownProfile, learnerA).expect(200)
        .expect(({ body }) => expect(body.data.items[0].plan).toMatchObject({ completedCount: 1, totalCount: 2 }));
    } finally {
      await db!.query('UPDATE training_results SET evidence_summary=? WHERE instance_id=?', [JSON.stringify(originalResult.summary), a.instance]);
      await db!.query("UPDATE learning_tasks SET status='DONE',completed_at=? WHERE id=?", [completedTask.completedAt, a.read]);
      await db!.query("UPDATE learning_instances SET status='COMPLETED',completed_count=2,completed_at=? WHERE id=?", [completedInstance.completedAt, a.instance]);
    }
    await authGet(archivedSubmissions, profileReader).expect(200)
      .expect(({ body }) => expect(body.data.items[0]).toMatchObject({ id: pending.id, review: null }));
    await workbench(editor).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ expiredReviews: 0, pendingClosures: 0 }));
    await close().expect(409);
    await authGet(plan, learnerB).expect(200).expect(({ body }) => expect(body.data.outcome).toBe('NOT_GRADUATED'));
    await authGet(task(b.practice), learnerB).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      status: 'SUBMITTED', displayStatus: 'NOT_GRADUATED', lockedReason: '审核截止时，该实践提交仍未审核', allowedCommands: [],
    }));
    const results = await db!.query('SELECT outcome FROM training_results WHERE instance_id IN (?) ORDER BY outcome', [[a.instance, b.instance]]);
    expect(results.map(({ outcome }: { outcome: string }) => outcome)).toEqual(['GRADUATED', 'NOT_GRADUATED']);
    await authGet('/api/v1/submissions/' + pending.id, nextMentor).expect(200).expect(({ body }) =>
      expect(body.data).toMatchObject({ review: null, displayStatus: 'NOT_GRADUATED' }));
    const [replacement] = await db!.query("SELECT id FROM users WHERE username='draft-manager'");
    const [replacementEmployee] = await db!.query('SELECT id FROM employees WHERE user_id=?', [replacement.id]);
    const [original] = await db!.query('SELECT user_id AS userId FROM employees WHERE id=?', [a.id]);
    await db!.query('UPDATE employees SET user_id=NULL WHERE id=?', [replacementEmployee.id]);
    await db!.query('UPDATE employees SET user_id=? WHERE id=?', [replacement.id, a.id]);
    try {
      await authGet('/api/v1/files/' + attachment.id + '/download', draftManager).expect(200);
      await authGet('/api/v1/files/' + attachment.id + '/download', learnerA).expect(401);
    } finally {
      await db!.query('UPDATE employees SET user_id=? WHERE id=?', [original.userId, a.id]);
      await db!.query('UPDATE employees SET user_id=? WHERE id=?', [replacement.id, replacementEmployee.id]);
    }
  }, 30000);

  it('keeps both plan modes separate and binds an authorized preview to the saved revision and employee IDs', async () => {
    const path = '/api/v1/training-plans';
    const previewPath = '/api/v1/employees/selection-preview';
    const quickCoursesPath = path + '/quick-course-options';
    await http().get(quickCoursesPath).expect(401);
    await authGet(quickCoursesPath, scopedPlanner).expect(403);
    await authGet(quickCoursesPath, reader).expect(403);
    await authGet(quickCoursesPath).query({ page: 1, pageSize: 20, keyword: '未匹配的课程名称' }).expect(200)
      .expect(({ body }) => expect(body.data).toEqual({ items: [], total: 0, page: 1, pageSize: 20 }));
    const employeeId = randomUUID();
    const outsideEmployeeId = randomUUID();
    const outsideDepartment = randomUUID();
    const position = randomUUID();
    const userId = randomUUID();
    const outsideUserId = randomUUID();
    for (const [id, username] of [[userId, 'preview-local'], [outsideUserId, 'preview-external']]) {
      await db!.query(`INSERT INTO users (id,username,password_hash,display_name)
        SELECT ?,?,password_hash,? FROM users WHERE username = 'category-reader'`, [id, username, username]);
    }
    await db!.query("INSERT INTO departments (id,name) VALUES (?, '培训范围以外')", [outsideDepartment]);
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?, 'preview-position', '预览岗位')", [position]);
    await db!.query(`INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id,created_at)
      VALUES (?, 'PREVIEW-01', '范围内员工', ?, ?, ?, UTC_TIMESTAMP(3)), (?, 'PREVIEW-02', '外部员工', ?, ?, ?, UTC_TIMESTAMP(3))`,
    [employeeId, userId, plannerDepartment, position, outsideEmployeeId, outsideUserId, outsideDepartment, position]);
    await authPost(path, templateManager).send({ name: '无权', mode: 'QUICK' }).expect(403);
    const { body: { data: plan } } = await authPost(path, scopedPlanner).send({ name: '阶段草稿', mode: 'PHASED' }).expect(201);
    expect(plan).toMatchObject({ status: 'DRAFT', revision: 1, draft: { selection: null, templateVersionId: null } });
    await authGet(path + '/' + plan.id).expect(404);
    const save = () => http().put(path + '/' + plan.id + '/draft').set('Authorization', scopedPlanner);
    const selection = { mode: 'EXPLICIT', ids: [employeeId] };
    const draft = { name: plan.name, revision: 1, startAt: null, dueAt: null, selection,
      templateVersionId: null, approverId: null, mentorId: null, reviewGraceDays: null };
    await save().send({ ...draft, courseVersionIds: [] }).expect(422);
    await save().send({ ...draft, selection: { ...selection, ids: [outsideEmployeeId] } }).expect(403);
    await save().send({ ...draft, startAt: '2028-01-02T00:00:00Z', dueAt: '2028-01-01T00:00:00Z' }).expect(422);
    await save().send(draft).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ revision: 2, draft: { selection } }));
    await save().send(draft).expect(409);
    await authGet(path + '/employee-options', scopedPlanner).query({ keyword: 'PREVIEW' }).expect(200)
      .expect(({ body }) => expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual([employeeId]));
    await authGet(path + '/' + plan.id + '/definition-options', scopedPlanner).expect(200);
    const [externalApprover] = await db!.query("SELECT id FROM users WHERE username = 'plan-approver'");
    await authGet(path + '/' + plan.id + '/assignee-options', scopedPlanner).query({ kind: 'APPROVER', keyword: 'plan-approver' })
      .expect(200).expect(({ body }) => expect(body.data.items).toContainEqual({ id: externalApprover.id, displayName: 'plan-approver' }));
    await authGet(path + '/' + plan.id + '/assignee-options').query({ kind: 'APPROVER' }).expect(404);
    await authGet(path, scopedPlanner).query({ mode: 'PHASED' }).expect(200)
      .expect(({ body }) => expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual([plan.id]));
    const requestPreview = (revision: number, ids: string[]) => authPost(previewPath, scopedPlanner)
      .send({ planId: plan.id, revision, selection: { mode: 'EXPLICIT', ids } });
    await requestPreview(1, [employeeId]).expect(409);
    await requestPreview(2, [outsideEmployeeId]).expect(409);
    const { body: { data: preview } } = await requestPreview(2, [employeeId]).expect(200);
    expect(preview).toMatchObject({ count: 1, sample: [{ id: employeeId, displayName: '范围内员工', deptId: plannerDepartment }] });
    const [stored] = await db!.query(`SELECT plan_id AS planId, plan_revision AS revision,
      LENGTH(selection_hash) AS selectionHashLength, LENGTH(member_hash) AS memberHashLength,
      TIMESTAMPDIFF(SECOND, created_at, expires_at) AS expiresIn FROM employee_selection_previews WHERE id = ?`, [preview.previewId]);
    expect(stored).toMatchObject({ planId: plan.id, revision: 2 });
    expect([stored.selectionHashLength, stored.memberHashLength, stored.expiresIn].map(Number)).toEqual([32, 32, 600]);
    await db!.query("UPDATE employees SET status = 'INACTIVE' WHERE id = ?", [employeeId]);
    await requestPreview(2, [employeeId]).expect(409);
    await save().send({ ...draft, revision: 2, approverId: externalApprover.id }).expect(200)
      .expect(({ body }) => expect(body.data.draft.approverId).toBe(externalApprover.id));
    await db!.query('UPDATE employees SET dept_id = ? WHERE id = ?', [outsideDepartment, employeeId]);
    await authGet(path + '/' + plan.id, scopedPlanner).expect(403);
    await authGet(path, scopedPlanner).expect(200).expect(({ body }) => expect(body.data.items).toEqual([]));
    const quick = (await authPost(path, scopedPlanner).send({ name: '快速草稿', mode: 'QUICK' }).expect(201)).body.data;
    expect(quick.draft).toEqual({ name: '快速草稿', revision: 1, startAt: null, dueAt: null, selection: null, courseVersionIds: [] });
    await authGet(path + '/' + quick.id + '/definition-options', scopedPlanner).expect(200);
    await http().put(path + '/' + quick.id + '/draft').set('Authorization', scopedPlanner)
      .send({ name: quick.name, revision: 1, startAt: null, dueAt: null, selection: null, courseVersionIds: [] }).expect(200);
  });

  it('returns minimal position options to template readers without exposing the organization endpoint', async () => {
    const positionId = randomUUID();
    await db!.query("INSERT INTO positions (id, code, name, status) VALUES (?, 'template-position', '培养岗位', 'ACTIVE')", [positionId]);
    const path = '/api/v1/templates/position-options';
    await http().get(path).expect(401);
    await authGet(path, reader).expect(403);
    await authGet(path, scopedEditor).expect(200);
    await authGet('/api/v1/positions', templateManager).expect(403);
    await authGet(path, templateManager).query({ page: 1, pageSize: 100 }).expect(200).expect(({ body }) => {
      expect(body.data.items).toContainEqual({ id: positionId, name: '培养岗位', status: 'ACTIVE' });
    });
    await authPost('/api/v1/templates', templateManager)
      .send({ name: '按岗位培养', positionId, description: '' }).expect(201);
  });

  it('pages scoped staff and freezes matching selections only after rechecking exclusions, scope and roster drift', async () => {
    const base = '/api/v1/training-plans';
    const previewPath = '/api/v1/employees/selection-preview';
    const position = randomUUID(), outside = randomUUID();
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'matching-position','批量选人岗位')", [position]);
    await db!.query("INSERT INTO departments (id,parent_id,name) VALUES (?,?,'批量选人授权外子部门')", [outside, plannerDepartment]);
    const ids: string[] = [];
    for (const index of [1, 2, 3, 4]) {
      const userId = randomUUID(), employeeId = randomUUID(), no = 'MATCH-' + index;
      await db!.query(`INSERT INTO users (id,username,password_hash,display_name)
        SELECT ?,?,password_hash,? FROM users WHERE username='category-reader'`, [userId, no, no]);
      await db!.query('INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES (?,?,?,?,?,?)',
        [employeeId, no, no, userId, index === 4 ? outside : plannerDepartment, position]);
      ids.push(employeeId);
    }
    await authGet(base + '/employee-filters', scopedPlanner).expect(200).expect(({ body }) => {
      expect(body.data.departments.map(({ id }: { id: string }) => id)).toEqual([plannerDepartment]);
      expect(body.data.positions).toContainEqual({ id: position, name: '批量选人岗位' });
    });
    await authGet(base + '/employee-filters', reader).expect(403);
    await authGet(base + '/employee-options', editor).query({ keyword: 'MATCH-', deptId: plannerDepartment, positionId: position })
      .expect(200).expect(({ body }) => expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual(ids));
    await authGet(base + '/employee-options', scopedPlanner).query({ keyword: 'MATCH-', deptId: plannerDepartment, positionId: position,
      page: 2, pageSize: 1 }).expect(200).expect(({ body }) => {
      expect(body.data).toMatchObject({ items: [{ id: ids[1] }], total: 3, page: 2, pageSize: 1 });
    });
    const { course } = await courseFixture('批量审批资源');
    const resource = await newVersion(course.id);
    await save(resource.id).send({ revision: 1, title: '批量审批资源', content: '阅读说明', summary: '', estimatedMinutes: 0, fileIds: [] }).expect(200);
    await publish(resource.id).send({ revision: 2 }).expect(200);
    const fields = { name: '批量审批模板', positionId: null, description: '' };
    const template = (await authPost('/api/v1/templates').send(fields).expect(201)).body.data;
    const version = '/api/v1/template-versions/' + template.versionId;
    await http().put(version + '/draft').set('Authorization', editor).send({ ...fields, revision: 1, stages: [{
      id: randomUUID(), title: '阅读', suggestedDays: null, sortOrder: 1,
      tasks: [{ id: randomUUID(), type: 'READ', courseVersionId: resource.id, title: '阅读', sortOrder: 1 }],
    }] }).expect(200);
    await authPost(version + '/publish').send({ revision: 2 }).expect(200);
    const [approver] = await db!.query("SELECT id FROM users WHERE username='plan-approver'");
    const [target] = await db!.query("SELECT id FROM users WHERE username='plan-takeover'");
    const plan = (await authPost(base, scopedPlanner).send({ name: '范围全选审批', mode: 'PHASED' }).expect(201)).body.data;
    const url = base + '/' + plan.id;
    await authPost(url + '/transfer-owner', scopedTransferOperator).send({ revision: 1, newOwnerId: target.id, reason: '没有目标的草稿' }).expect(403);
    const selection = { mode: 'ALL_MATCHING', filter: { deptId: plannerDepartment, keyword: 'MATCH-', positionId: position }, excludedIds: [ids[1]] };
    const draft = { revision: 1, name: plan.name, startAt: '2020-01-01T00:00:00Z', dueAt: new Date(Date.now() + 86400000).toISOString(),
      selection, templateVersionId: template.versionId, approverId: approver.id, mentorId: null, reviewGraceDays: 0 };
    const saveDraft = () => http().put(url + '/draft').set('Authorization', scopedPlanner);
    await saveDraft().send({ ...draft, selection: { ...selection, ids: [ids[0]] } }).expect(422);
    await saveDraft().send({ ...draft, selection: { ...selection, filter: { deptId: outside } } }).expect(403);
    await saveDraft().send(draft).expect(200);
    await authGet(base, scopedPlanner).query({ keyword: plan.name }).expect(200)
      .expect(({ body }) => expect(body.data.items[0].id).toBe(plan.id));
    const preview = (token: string, revision: number) => authPost(previewPath, token).send({ planId: plan.id, revision, selection });
    const original = (await preview(scopedPlanner, 2).expect(200)).body.data;
    expect(original.sample.map(({ id }: { id: string }) => id).sort()).toEqual([ids[0], ids[2]].sort());
    await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [outside, ids[2]]);
    await authPost(url + '/submit', scopedPlanner).send({ revision: 2, previewId: original.previewId }).expect(409)
      .expect(({ body }) => expect(body.data.reason).toBe('SELECTION_CHANGED'));
    await authPost(url + '/transfer-owner', transferOperator).send({ revision: 2, newOwnerId: target.id, reason: '原负责人缺少下发权限' }).expect(200);
    await authPost(url + '/submit', transferOperator).send({ revision: 3, previewId: original.previewId }).expect(409)
      .expect(({ body }) => expect(body.data.reason).toBe('PREVIEW_EXPIRED'));
    // 新负责人有全组织权限，原筛选的部门授权上限仍然有效。
    const refreshed = (await preview(transferOperator, 3).expect(200)).body.data;
    expect(refreshed.sample.map(({ id }: { id: string }) => id)).toEqual([ids[0]]);
    await authGet(base + '/employee-options', transferOperator).query({ planId: plan.id, deptId: plannerDepartment, keyword: 'MATCH-', positionId: position })
      .expect(200).expect(({ body }) => expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual([ids[0], ids[1]]));
    await authPost(url + '/submit', transferOperator).send({ revision: 3, previewId: refreshed.previewId }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'PENDING', memberCount: 1 }));
    await authGet('/api/v1/plan-approvals', approverOnly).query({ keyword: plan.name }).expect(200)
      .expect(({ body }) => expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual([plan.id]));
    const [next] = await db!.query("SELECT id FROM users WHERE username='category-editor'");
    const [role] = await db!.query("SELECT id FROM roles WHERE code='plan-takeover'");
    const [permission] = await db!.query("SELECT id FROM permissions WHERE code='training:plan:publish'");
    await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [role.id, permission.id]);
    try {
      await authPost(url + '/transfer-owner', scopedTransferOperator).send({ revision: 4, newOwnerId: next.id, reason: '待审时负责人失权' })
        .expect(200).expect(({ body }) => expect(body.data).toMatchObject({ status: 'PENDING', revision: 5, ownerId: next.id,
          approvals: [{ action: 'SUBMIT', actorId: target.id }] }));
    } finally { await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [role.id, permission.id]); }
    await authPost(url + '/approve', approverOnly).send({ revision: 4 }).expect(409);
    await authPost(url + '/approve', approverOnly).send({ revision: 5 }).expect(200);
  });

  it('transfers an approved plan once, with distinct scope, reviewer separation and unchanged frozen facts', async () => {
    const base = '/api/v1/training-plans';
    const [creator] = await db!.query("SELECT id FROM users WHERE username='category-editor'");
    const [receiver] = await db!.query("SELECT id FROM users WHERE username='plan-takeover'");
    const [reviewer] = await db!.query("SELECT id FROM users WHERE username='plan-approver'");
    const position = randomUUID(), department = randomUUID(), employee = randomUUID(), user = randomUUID(), planId = randomUUID();
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'transfer-position','接管测试岗位')", [position]);
    await db!.query("INSERT INTO departments (id,name) VALUES (?,'接管权限外部门')", [department]);
    await db!.query(`INSERT INTO users (id,username,password_hash,display_name)
      SELECT ?,'transfer-staff',password_hash,'接管员工' FROM users WHERE username='category-reader'`, [user]);
    await db!.query("INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES (?,'TRANSFER','接管员工',?,?,?)",
      [employee, user, department, position]);
    const template = (await authPost('/api/v1/templates').send({ name: '接管事实模板', positionId: null, description: '' }).expect(201)).body.data;
    await db!.query(`INSERT INTO training_plans (id,name,mode,template_version_id,draft_config,created_by,owner_id,approver_id,
      start_at,due_at,review_until,status,revision,submitted_revision)
      VALUES (?,'审批后接管计划','PHASED',?,JSON_OBJECT(),?,?,?,UTC_TIMESTAMP(3)-INTERVAL 1 DAY,UTC_TIMESTAMP(3)+INTERVAL 1 DAY,
        UTC_TIMESTAMP(3)+INTERVAL 1 DAY,'APPROVED',5,2)`, [planId, template.versionId, creator.id, creator.id, reviewer.id]);
    await db!.query(`INSERT INTO plan_members (id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot)
      VALUES (?,?,?,?,'历史部门',?)`, [randomUUID(), planId, employee, plannerDepartment, position]);
    await db!.query(`INSERT INTO plan_approvals (id,plan_id,submission_revision,actor_id,action,created_at)
      VALUES (?,?,2,?,'SUBMIT',UTC_TIMESTAMP(3)),(?,?,2,?,'APPROVE',UTC_TIMESTAMP(3))`,
    [randomUUID(), planId, creator.id, randomUUID(), planId, reviewer.id]);
    const url = base + '/' + planId;
    const takeover = (token: string, newOwnerId = receiver.id) => authPost(url + '/transfer-owner', token)
      .send({ revision: 5, newOwnerId, reason: '原负责人被撤回培训下发权限' });
    await takeover(transferOperator).expect(409).expect(({ body }) => expect(body.data.reason).toBe('OWNER_STILL_ELIGIBLE'));
    await db!.query("UPDATE employees SET status='INACTIVE' WHERE user_id=?", [creator.id]);
    try {
      await authGet(base + '/transfer-candidates', transferOperator).query({ keyword: '审批后接管' }).expect(200)
        .expect(({ body }) => expect(body.data.items[0].id).toBe(planId));
      await authGet(url, editor).expect(401);
    } finally { await db!.query("UPDATE employees SET status='ACTIVE' WHERE user_id=?", [creator.id]); }
    await takeover(scopedTransferOperator).expect(403);
    await takeover(editor).expect(403);
    const [role] = await db!.query("SELECT id FROM roles WHERE code='category-editor'");
    const [permission] = await db!.query("SELECT id FROM permissions WHERE code='training:plan:publish'");
    await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [role.id, permission.id]);
    try {
      await authGet(base + '/transfer-candidates', transferOperator).query({ keyword: '审批后接管' }).expect(200)
        .expect(({ body }) => expect(body.data.items[0]).toMatchObject({ id: planId, allowedCommands: ['TRANSFER_OWNER'] }));
      await authGet(url + '/owner-options', transferOperator).query({ keyword: 'plan-takeover' }).expect(200)
        .expect(({ body }) => expect(body.data.items).toEqual([{ id: receiver.id, displayName: 'plan-takeover' }]));
      await takeover(transferOperator, reviewer.id).expect(422)
        .expect(({ body }) => expect(body.data.reason).toBe('APPROVER_OWNER_CONFLICT'));
      const [outsideCandidate] = await db!.query("SELECT id FROM users WHERE username='category-scoped'");
      await takeover(transferOperator, outsideCandidate.id).expect(422)
        .expect(({ body }) => expect(body.data.reason).toBe('INVALID_NEW_OWNER'));
      const snapshot = () => db!.query('SELECT id,employee_id,dept_snapshot_id,dept_snapshot_name FROM plan_members WHERE plan_id=?', [planId]);
      const before = await snapshot();
      const replies = await Promise.all([takeover(transferOperator), takeover(transferOperator)]);
      expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
      const result = replies.find(({ status }) => status === 200)!.body.data;
      expect(result).toMatchObject({ status: 'APPROVED', revision: 6, createdBy: creator.id, ownerId: receiver.id, memberCount: 1 });
      expect(result.approvals.map(({ actorId }: { actorId: string }) => actorId)).toEqual([creator.id, reviewer.id]);
      expect(await snapshot()).toEqual(before);
      await authPost(url + '/withdraw', editor).send({ revision: 6, reason: '旧负责人命令' }).expect(403);
      await authGet(url, editor).expect(404);
      const [audit] = await db!.query("SELECT actor_id AS actorId,safe_detail AS detail FROM audit_logs WHERE resource_id=? AND action='TRAINING_PLAN_TRANSFER_OWNER'", [planId]);
      expect(audit).toMatchObject({ actorId: receiver.id, detail: { previousOwnerId: creator.id, newOwnerId: receiver.id, reason: '原负责人被撤回培训下发权限' } });
    } finally { await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [role.id, permission.id]); }
  });

  it('transfers an active plan to a scoped owner who can archive it after the previous owner loses close permission', async () => {
    const [creator] = await db!.query("SELECT id FROM users WHERE username='category-editor'");
    const [closer] = await db!.query("SELECT id FROM users WHERE username='category-scoped'");
    const [publisher] = await db!.query("SELECT id FROM users WHERE username='plan-takeover'");
    const [sourceRole] = await db!.query("SELECT id FROM roles WHERE code='category-editor'");
    const [targetRole] = await db!.query("SELECT id FROM roles WHERE code='category-scoped'");
    const [close] = await db!.query("SELECT id FROM permissions WHERE code='training:plan:close'");
    const [publishPermission] = await db!.query("SELECT id FROM permissions WHERE code='training:plan:direct-publish'");
    const planId = randomUUID(), position = randomUUID(), employee = randomUUID(), member = randomUUID(), instance = randomUUID();
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'close-takeover-role','归档测试岗位')", [position]);
    await db!.query("INSERT INTO employees (id,employee_no,display_name,dept_id,position_id) VALUES (?,'CLOSE-TRANSFER','归档员工',?,?)",
      [employee, plannerDepartment, position]);
    const template = (await authPost('/api/v1/templates').send({ name: '归档接管模板', positionId: null, description: '' }).expect(201)).body.data;
    await db!.query(`INSERT INTO training_plans (id,name,mode,template_version_id,draft_config,created_by,owner_id,
      start_at,due_at,review_until,status,revision,activated_at)
      VALUES (?,'归档接管计划','QUICK',?,JSON_OBJECT(),?,?,UTC_TIMESTAMP(3)-INTERVAL 3 DAY,UTC_TIMESTAMP(3)-INTERVAL 1 DAY,
        UTC_TIMESTAMP(3)-INTERVAL 1 DAY,'ACTIVE',5,UTC_TIMESTAMP(3)-INTERVAL 2 DAY)`,
    [planId, template.versionId, creator.id, creator.id]);
    await db!.query(`INSERT INTO plan_members (id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot)
      VALUES (?,?,?,?,'归档部门',?)`, [member, planId, employee, plannerDepartment, position]);
    await db!.query('INSERT INTO learning_instances (id,plan_member_id,total_count) VALUES (?,?,1)', [instance, member]);
    const base = '/api/v1/training-plans', url = base + '/' + planId;
    await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [sourceRole.id, close.id]);
    await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [targetRole.id, publishPermission.id]);
    try {
      await authPost(url + '/close', editor).send({ revision: 5 }).expect(403);
      await authGet('/api/v1/workbench/todos', editor).query({ planId }).expect(200)
        .expect(({ body }) => expect(body.data.pendingClosures).toBe(0));
      await authGet(base + '/transfer-candidates', scopedTransferOperator).query({ keyword: '归档接管计划' }).expect(200)
        .expect(({ body }) => expect(body.data.items).toMatchObject([{ id: planId, allowedCommands: ['TRANSFER_OWNER'] }]));
      await authGet(url, scopedTransferOperator).expect(200)
        .expect(({ body }) => expect(body.data.allowedCommands).toContain('TRANSFER_OWNER'));
      await authGet(url + '/owner-options', scopedTransferOperator).query({ keyword: 'category-scoped' }).expect(200)
        .expect(({ body }) => expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual([closer.id]));
      const transfer = (newOwnerId: string) => authPost(url + '/transfer-owner', scopedTransferOperator)
        .send({ revision: 5, newOwnerId, reason: '原负责人失去归档权限' });
      await transfer(publisher.id).expect(422).expect(({ body }) => expect(body.data.reason).toBe('INVALID_NEW_OWNER'));
      await transfer(closer.id).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ ownerId: closer.id, revision: 6 }));
      await authGet('/api/v1/workbench/todos', scopedEditor).query({ planId, deptId: plannerDepartment }).expect(200)
        .expect(({ body }) => expect(body.data.pendingClosures).toBe(1));
      // 模拟仍有审核宽限的计划，只有全员结业时才进入待关闭。
      await db!.query('UPDATE training_plans SET review_until=UTC_TIMESTAMP(3)+INTERVAL 1 DAY WHERE id=?', [planId]);
      await authGet('/api/v1/workbench/closures', scopedEditor).query({ planId }).expect(200)
        .expect(({ body }) => expect(body.data.total).toBe(0));
      await db!.query("UPDATE learning_instances SET status='COMPLETED',completed_count=1,completed_at=UTC_TIMESTAMP(3) WHERE id=?", [instance]);
      try {
        await authGet('/api/v1/workbench/closures', scopedEditor).query({ planId }).expect(200)
          .expect(({ body }) => expect(body.data).toMatchObject({ total: 1, items: [{ id: planId }] }));
      } finally {
        await db!.query("UPDATE learning_instances SET status='IN_PROGRESS',completed_count=0,completed_at=NULL WHERE id=?", [instance]);
        await db!.query('UPDATE training_plans SET review_until=due_at WHERE id=?', [planId]);
      }
      await authGet(url, scopedEditor).expect(200).expect(({ body }) => expect(body.data.allowedCommands).toContain('CLOSE'));
      await authPost(url + '/close', scopedEditor).send({ revision: 6 }).expect(200)
        .expect(({ body }) => expect(body.data).toMatchObject({ status: 'CLOSED', revision: 7 }));
      expect(await db!.query('SELECT outcome FROM training_results WHERE instance_id=?', [instance])).toEqual([{ outcome: 'NOT_GRADUATED' }]);
    } finally {
      await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?),(?,?)',
        [sourceRole.id, close.id, targetRole.id, publishPermission.id]);
    }
  });

  it('pages eligible transfers across matching names without querying each plan and owner separately', async () => {
    const [owner] = await db!.query("SELECT id FROM users WHERE username='scoped-planner'");
    const [fixture] = await db!.query("SELECT u.password_hash AS passwordHash, r.id AS roleId FROM users u CROSS JOIN roles r WHERE u.username='category-reader' AND r.code='category-editor'");
    const ids = Array.from({ length: 101 }, () => randomUUID()).sort();
    const userIds = Array.from({ length: 101 }, () => randomUUID()).sort();
    const roleGrants = userIds.map((id) => [randomUUID(), id, fixture.roleId]);
    const position = randomUUID(), employee = randomUUID();
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'transfer-batch-position','批量接管岗位')", [position]);
    await db!.query("INSERT INTO employees (id,employee_no,display_name,dept_id,position_id) VALUES (?,'TRANSFER-BATCH','批量接管员工',?,?)",
      [employee, plannerDepartment, position]);
    const explicit = JSON.stringify({ selection: { mode: 'EXPLICIT', ids: [employee] } });
    await db!.query('INSERT INTO training_plans (id,name,mode,draft_config,created_by,owner_id) VALUES ?',
      [ids.map((id, index) => [id, '接管批量分页', 'QUICK', index === 0 || index === 100 ? explicit : '{}', owner.id, owner.id])]);
    await db!.query('INSERT INTO users (id,username,display_name,password_hash) VALUES ?',
      [userIds.map((id, index) => [id, 'bulk-owner-' + index, '接管候选批量', fixture.passwordHash])]);
    await db!.query('INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES ?',
      [userIds.map((id, index) => [randomUUID(), 'bulk-owner-' + index, '接管候选批量', id, operatorDepartment, operatorPosition])]);
    await db!.query('INSERT INTO user_roles (id,user_id,role_id) VALUES ?', [roleGrants]);
    await db!.query('INSERT INTO role_scopes (id,user_role_id,scope_type) VALUES ?',
      [roleGrants.map(([id]) => [randomUUID(), id, 'ALL'])]);
    const queries = jest.spyOn(db!.logger, 'logQuery');
    try {
      await authGet('/api/v1/training-plans/transfer-candidates', transferOperator)
        .query({ keyword: '接管批量分页', page: 2, pageSize: 100 }).expect(200)
        .expect(({ body }) => expect(body.data).toMatchObject({ total: 101, page: 2, items: [{ id: ids[100] }] }));
      expect(queries.mock.calls.length).toBeLessThan(20);
      await authGet('/api/v1/training-plans/transfer-candidates', scopedTransferOperator)
        .query({ keyword: '接管批量分页' }).expect(200)
        .expect(({ body }) => expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual([ids[0], ids[100]]));
      queries.mockClear();
      await authGet('/api/v1/training-plans/' + ids[0] + '/owner-options', transferOperator)
        .query({ keyword: '接管候选批量', page: 2, pageSize: 100 }).expect(200)
        .expect(({ body }) => expect(body.data).toMatchObject({ total: 101, page: 2, items: [{ id: userIds[100] }] }));
      expect(queries.mock.calls.length).toBeLessThan(20);
    } finally { queries.mockRestore(); }
  });

  (redisTestUrl ? it : it.skip)('dispatches a quick plan to two employees through Redis, deduplicates requests, and converges after the deadline', async () => {
    const { course } = await courseFixture('队列资料');
    const resource = await newVersion(course.id);
    await http().put(versionPath(resource.id) + '/draft').set('Authorization', editor)
      .send({ revision: 1, title: '队列资料', content: '学习正文', summary: '', estimatedMinutes: 0, fileIds: [] }).expect(200);
    await publish(resource.id).send({ revision: 2 }).expect(200);
    const positionId = randomUUID();
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'queue-job-position','下发作业测试岗位')", [positionId]);
    const [seed] = await db!.query("SELECT password_hash AS passwordHash FROM users WHERE username = 'category-reader'");
    const ids: string[] = [];
    for (const index of [1, 2]) {
      const userId = randomUUID(), employeeId = randomUUID();
      await db!.query('INSERT INTO users (id,username,display_name,password_hash) VALUES (?,?,?,?)',
        [userId, 'queue-test-' + index, '队列员工 ' + index, seed.passwordHash]);
      await db!.query(`INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id,created_at)
        VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(3))`, [employeeId, 'QUEUE-' + index, '队列员工 ' + index, userId, plannerDepartment, positionId]);
      ids.push(employeeId);
    }
    const selection = { mode: 'EXPLICIT', ids };
    const createDraft = async (seconds: number, selected = selection, courseVersionIds = [resource.id]) => {
      const base = '/api/v1/training-plans';
      const plan = (await authPost(base).send({ name: '快速下发', mode: 'QUICK' }).expect(201)).body.data;
      const dueAt = new Date(Date.now() + seconds * 1000).toISOString();
      await http().put(base + '/' + plan.id + '/draft').set('Authorization', editor).send({ revision: 1, name: plan.name,
        startAt: '2020-01-01T00:00:00Z', dueAt, selection: selected, courseVersionIds }).expect(200);
      const preview = (await authPost('/api/v1/employees/selection-preview')
        .send({ planId: plan.id, revision: 2, selection: selected }).expect(200)).body.data;
      return { ...plan, previewId: preview.previewId, url: base + '/' + plan.id, key: randomUUID() };
    };
    const send = (plan: Awaited<ReturnType<typeof createDraft>>, revision = 2, key = plan.key) => authPost(plan.url + '/direct-publish')
      .set('Idempotency-Key', key).send({ revision, previewId: plan.previewId });
    const plan = await createDraft(60);
    const accepted = (await send(plan).expect(202)).body.data;
    expect(accepted).toMatchObject({ id: plan.id, status: 'PUBLISHING' });
    await send(plan).expect(200).expect(({ body }) => expect(body.data.jobId).toBe(accepted.jobId));
    await send(plan, 3).expect(409).expect(({ body }) => expect(body.data.reason).toBe('IDEMPOTENCY_KEY_REUSED'));
    const secondKey = randomUUID();
    await send(plan, 2, secondKey).expect(200).expect(({ body }) => expect(body.data.jobId).toBe(accepted.jobId));
    await send(plan, 3, secondKey).expect(409).expect(({ body }) => expect(body.data.reason).toBe('IDEMPOTENCY_KEY_REUSED'));
    await send(plan, 3, randomUUID()).expect(409).expect(({ body }) => expect(body.data.reason).toBe('STATE_CONFLICT'));
    await authGet('/api/v1/jobs/' + accepted.jobId, reader).expect(404);
    expect(await finish(accepted.jobId, 'SUCCEEDED')).toMatchObject({ attempt: 1, expectedCount: 2, successCount: 2 });
    await authGet('/api/v1/jobs').query({ planId: plan.id, status: 'SUCCEEDED', pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 1, items: [{ id: accepted.jobId, planName: plan.name, retryable: false }] }));
    await authGet('/api/v1/jobs', scopedEditor).query({ planId: plan.id }).expect(200)
      .expect(({ body }) => expect(body.data.total).toBe(0));
    await authGet('/api/v1/jobs', reader).expect(403);
    await authGet('/api/v1/jobs/' + accepted.jobId + '/items', scopedEditor).expect(404);
    await authGet('/api/v1/jobs/' + accepted.jobId + '/items').query({ status: 'SUCCEEDED', pageSize: 1 }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 2, items: [{ status: 'SUCCEEDED', errorCode: null }] }));
    expect((await authGet(plan.url).expect(200)).body.data).toMatchObject({ status: 'ACTIVE', jobId: accepted.jobId, memberCount: 2 });
    await authGet('/api/v1/training-plans/mentor-assignments', mentorOperator).query({ planId: plan.id }).expect(200)
      .expect(({ body }) => expect(body.data.total).toBe(0));
    const cancel = (url: string, revision: number) => authPost(url + '/cancel').send({ revision, reason: '停止本次培训' });
    await cancel(plan.url, (await authGet(plan.url)).body.data.revision).expect(409);
    const generated = await db!.query(`SELECT m.employee_id AS employeeId,k.course_version_id AS courseVersionId,lt.status FROM learning_tasks lt
      JOIN template_tasks k ON k.id = lt.template_task_id JOIN learning_instances i ON i.id = lt.instance_id
      JOIN plan_members m ON m.id = i.plan_member_id WHERE m.plan_id = ? ORDER BY m.employee_id`, [plan.id]);
    expect(generated).toEqual(ids.sort().map((employeeId) => ({ employeeId, courseVersionId: resource.id, status: 'READY' })));
    const [learner] = await db!.query("SELECT e.id,e.employee_no AS employeeNo FROM employees e JOIN users u ON u.id=e.user_id WHERE u.username='queue-test-1'");
    const { accessToken } = await app!.get(EltdAuthService).login(learner.employeeNo, password);
    const learnerToken = 'Bearer ' + accessToken;
    const profilePath = '/api/v1/me/training-profile';
    const [quickTask] = await db!.query(`SELECT t.id FROM learning_tasks t JOIN learning_instances i ON i.id=t.instance_id
      JOIN plan_members m ON m.id=i.plan_member_id WHERE m.plan_id=? AND m.employee_id=?`, [plan.id, learner.id]);
    await db!.query("UPDATE positions SET name='已改名岗位' WHERE id=?", [positionId]);
    const quickTaskPath = '/api/v1/me/learning-tasks/' + quickTask.id;
    await authPost(quickTaskPath + '/start', learnerToken).send({ revision: 1 }).expect(200);
    await authPost(quickTaskPath + '/complete', learnerToken).set('Idempotency-Key', randomUUID()).send({ revision: 2 }).expect(200);
    await authGet(profilePath, learnerToken).expect(200).expect(({ body }) => expect(body.data.items).toMatchObject([{
      plan: { id: plan.id, mode: 'QUICK', status: 'ACTIVE', outcome: 'GRADUATED' },
      completedTags: ['下发作业测试岗位', '队列资料'], evidenceTaskIds: [quickTask.id],
    }]));
    await authGet('/api/v1/analytics/training', statisticsReader).query({ planId: plan.id }).expect(200)
      .expect(({ body }) => expect(body.data.overall).toMatchObject({ memberCount: 2, graduatedCount: 1, completionRate: 0.5 }));
    const exportPath = '/api/v1/jobs/result-export';
    const exportKey = randomUUID();
    const requestExport = (token: string, key: string, metric = 'GRADUATED') =>
      authPost(exportPath, token).set('Idempotency-Key', key).send({ filter: { planId: plan.id, metric } });
    const waitExport = async (id: string, token: string, expected: string) => {
      for (let spin = 0; spin < 100; spin++) {
        const { body } = await authGet(exportPath + '/' + id, token).expect(200);
        if (body.data.status === expected) return body.data;
        if (['FAILED', 'SUCCEEDED'].includes(body.data.status)) throw new Error(JSON.stringify(body.data));
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      throw new Error('等待导出作业超时');
    };
    const formulaName = '=SUM(1,2) "测试"';
    const [savedLearner] = await db!.query('SELECT display_name,dept_id FROM employees WHERE id=?', [learner.id]);
    await db!.query('UPDATE employees SET display_name=? WHERE id=?', [formulaName, learner.id]);
    try {
      await requestExport(statisticsReader, randomUUID()).expect(403);
      const { body } = await requestExport(scopedResultExporter, exportKey).expect(202);
      const exportId = body.data.jobId;
      await requestExport(scopedResultExporter, exportKey).expect(200)
        .expect(({ body }) => expect(body.data.jobId).toBe(exportId));
      await requestExport(scopedResultExporter, exportKey, 'ALL').expect(409);
      await authGet(exportPath + '/' + exportId, resultExporter).expect(404);
      await authGet(exportPath, resultExporter).expect(200).expect(({ body }) => expect(body.data.total).toBe(0));
      const file = await waitExport(exportId, scopedResultExporter, 'SUCCEEDED');
      expect(file).toMatchObject({ attempt: 1, successCount: 1, retryable: false, fileName: '培训结果.csv' });
      await authGet('/api/v1/analytics/training/members', scopedStatisticsReader)
        .query({ planId: plan.id, metric: 'GRADUATED' }).expect(200)
        .expect(({ body }) => expect(body.data.total).toBe(file.successCount));
      await authGet(exportPath, exportManager).expect(200)
        .expect(({ body }) => expect(body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: exportId })])));
      const download = '/api/v1/files/' + file.resultFileId + '/download';
      await authGet(download, resultExporter).expect(404);
      await authGet(download, exportManager).expect(200).expect(({ body }) => {
        const text = (body as Buffer).toString('utf8');
        expect(text).toContain('﻿"培训计划","员工姓名"');
        expect(text).toContain(`"'${formulaName.replaceAll('"', '""')}"`);
        expect(text).toContain('"统计时间（UTC）"\r\n');
        expect(text).toMatch(/,"\d{4}-\d{2}-\d{2}T[\d:.]+Z"\r\n$/);
        expect(text.trimEnd().split('\r\n')).toHaveLength(2);
      });
      const changedDept = randomUUID();
      await db!.query("INSERT INTO departments (id,name) VALUES (?, '导出权限变化测试')", [changedDept]);
      await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [changedDept, learner.id]);
      try {
        await authGet(download, scopedResultExporter).expect(403);
        await authGet(exportPath + '/' + exportId, scopedResultExporter).expect(404);
        await authGet(exportPath, scopedResultExporter).expect(200)
          .expect(({ body }) => expect(body.data.items.some(({ id }: { id: string }) => id === exportId)).toBe(false));
      } finally {
        await db!.query('UPDATE employees SET dept_id=? WHERE id=?', [savedLearner.dept_id, learner.id]);
      }
      await db!.query('UPDATE files SET expires_at=UTC_TIMESTAMP(3)-INTERVAL 1 SECOND WHERE id=?', [file.resultFileId]);
      await authGet(download, exportManager).expect(404);
    } finally {
      await db!.query('UPDATE employees SET display_name=? WHERE id=?', [savedLearner.display_name, learner.id]);
    }
    const exportQueue = new Queue(exportQueueName, { prefix: schema, connection: publishConnection(redisTestUrl!) });
    const [grant] = await db!.query(`SELECT r.id AS roleId,p.id AS permissionId FROM roles r
      JOIN permissions p ON p.code='analytics:export' WHERE r.code='result-scoped-exporter'`);
    try {
      try {
        await exportQueue.pause();
        const queued = (await requestExport(scopedResultExporter, randomUUID()).expect(202)).body.data.jobId;
        await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [grant.roleId, grant.permissionId]);
        await exportQueue.resume();
        expect(await waitExport(queued, exportManager, 'FAILED')).toMatchObject({
          failureReason: 'EXPORT_PERMISSION_CHANGED', resultFileId: null, retryable: false,
        });
      } finally {
        await db!.query('INSERT IGNORE INTO role_permissions (role_id,permission_id) VALUES (?,?)', [grant.roleId, grant.permissionId]);
      }
      await exportQueue.pause();
      const recovered = (await requestExport(scopedResultExporter, randomUUID()).expect(202)).body.data.jobId;
      await db!.query('UPDATE async_jobs SET dispatch_failures=2,next_dispatch_at=UTC_TIMESTAMP(3) WHERE id=?', [recovered]);
      let dispatchFailures = 2;
      for (let spin = 0; spin < 60 && dispatchFailures; spin++) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        const [job] = await db!.query('SELECT status,dispatch_failures FROM async_jobs WHERE id=?', [recovered]);
        expect(job.status).toBe('QUEUED');
        dispatchFailures = job.dispatch_failures;
      }
      expect(dispatchFailures).toBe(0);
      await exportQueue.resume();
      expect(await waitExport(recovered, scopedResultExporter, 'SUCCEEDED')).toMatchObject({ attempt: 1 });

      await exportQueue.pause();
      const orphan = (await requestExport(scopedResultExporter, randomUUID()).expect(202)).body.data.jobId;
      // 模拟 DB 记为执行中后，执行进程与 Redis 任务记录同时丢失。
      await db!.query(`UPDATE async_jobs SET status='RUNNING',attempt=2,started_at=UTC_TIMESTAMP(3),
        next_dispatch_at=UTC_TIMESTAMP(3) WHERE id=?`, [orphan]);
      await exportQueue.resume();
      expect(await waitExport(orphan, scopedResultExporter, 'SUCCEEDED')).toMatchObject({ attempt: 3, successCount: 1 });

      await exportQueue.pause();
      const exhausted = (await requestExport(scopedResultExporter, randomUUID()).expect(202)).body.data.jobId;
      await db!.query(`UPDATE async_jobs SET status='RUNNING',attempt=3,started_at=UTC_TIMESTAMP(3),
        next_dispatch_at=UTC_TIMESTAMP(3) WHERE id=?`, [exhausted]);
      expect(await waitExport(exhausted, scopedResultExporter, 'FAILED')).toMatchObject({
        attempt: 3, failureReason: 'PROCESSING_FAILED', retryable: true,
      });
      const retry = (token: string, expectedAttempt: number) =>
        authPost(exportPath + '/' + exhausted + '/retry', token).send({ expectedAttempt });
      await retry(exportManager, 3).expect(404);
      await retry(scopedResultExporter, 2).expect(409);
      await retry(scopedResultExporter, 3).expect(202)
        .expect(({ body }) => expect(body.data).toMatchObject({ jobId: exhausted, attempt: 4, status: 'RETRY_PENDING' }));
      await retry(scopedResultExporter, 3).expect(409);
      await exportQueue.resume();
      expect(await waitExport(exhausted, scopedResultExporter, 'SUCCEEDED')).toMatchObject({ attempt: 4, successCount: 1 });
    } finally {
      try { await exportQueue.resume(); } finally { await exportQueue.close(); }
    }
    const outside = randomUUID(), limitedRole = randomUUID(), limitedGrant = randomUUID();
    const [editorRole] = await db!.query("SELECT id FROM roles WHERE code = 'category-editor'");
    const [editorUser] = await db!.query("SELECT id FROM users WHERE username = 'category-editor'");
    const [managePermission] = await db!.query("SELECT id FROM permissions WHERE code = 'training:plan:create'");
    const beforeScopeChange = await createDraft(60);
    await db!.query("INSERT INTO departments (id,name) VALUES (?, '发布员管理范围外测试')", [outside]);
    await db!.query("INSERT INTO roles (id,code,name) VALUES (?, 'queue-limited-plan-owner', '受限计划负责人')", [limitedRole]);
    await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [limitedRole, managePermission.id]);
    await db!.query('INSERT INTO user_roles (id,user_id,role_id) VALUES (?,?,?)', [limitedGrant, editorUser.id, limitedRole]);
    await db!.query("INSERT INTO role_scopes (id,user_role_id,scope_type,department_id) VALUES (?,?,'DEPARTMENT',?)", [randomUUID(), limitedGrant, outside]);
    await db!.query('DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?', [editorRole.id, managePermission.id]);
    try {
      await send(plan).expect(403);
      await send(plan, 2, randomUUID()).expect(403);
      await send(beforeScopeChange).expect(403);
      await authGet('/api/v1/jobs').query({ planId: plan.id }).expect(200).expect(({ body }) => expect(body.data.total).toBe(0));
      await authGet('/api/v1/jobs/' + accepted.jobId + '/items').expect(403);
      expect(await db!.query('SELECT id FROM async_jobs WHERE plan_id = ?', [beforeScopeChange.id])).toEqual([]);
    } finally {
      await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [editorRole.id, managePermission.id]);
    }
    const queue = new Queue(queueName, { prefix: schema, connection: { ...publishConnection(redisTestUrl!), commandTimeout: 2500 } });
    try {
      await queue.pause();
      const competing = await createDraft(60);
      const race = await Promise.all([cancel(competing.url, 2), send(competing)]);
      if (race[0].status === 200) {
        expect(race[1].status).toBe(409);
        expect(await db!.query('SELECT id FROM async_jobs WHERE plan_id=?', [competing.id])).toEqual([]);
      } else {
        expect(race.map(({ status }) => status)).toEqual([409, 202]);
        expect((await authGet(competing.url)).body.data.status).toBe('PUBLISHING');
      }
      const transferring = await createDraft(60);
      const queued = (await send(transferring).expect(202)).body.data;
      const [publishPermission] = await db!.query("SELECT id FROM permissions WHERE code='training:plan:direct-publish'");
      const [newOwner] = await db!.query("SELECT id FROM users WHERE username='plan-takeover'");
      const jobFacts = () => db!.query('SELECT id,requester_id,attempt,input_json FROM async_jobs WHERE id=?', [queued.jobId]);
      const originalJob = await jobFacts();
      await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [editorRole.id, publishPermission.id]);
      try {
        await authPost(transferring.url + '/transfer-owner', transferOperator).send({ revision: queued.revision,
          newOwnerId: newOwner.id, reason: '下发期间原负责人失权' }).expect(200)
          .expect(({ body }) => expect(body.data).toMatchObject({ status: 'PUBLISHING', jobId: queued.jobId, ownerId: newOwner.id }));
      } finally {
        await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [editorRole.id, publishPermission.id]);
      }
      expect(await jobFacts()).toEqual(originalJob);
      await authGet('/api/v1/jobs/' + queued.jobId, editor).expect(404);
      await authGet('/api/v1/jobs/' + queued.jobId, transferOperator).expect(200);
      await queue.resume();
      expect(await finish(queued.jobId, 'SUCCEEDED', transferOperator)).toMatchObject({ successCount: 2, attempt: 1 });
      await queue.pause();
      const expiring = await createDraft(3);
      const { jobId } = (await send(expiring).expect(202)).body.data;
      const failed = await finish(jobId, 'FAILED');
      expect(failed).toMatchObject({ failureReason: 'PUBLISH_DEADLINE_EXCEEDED', retryable: false, successCount: 0 });
      expect((await authGet(expiring.url).expect(200)).body.data.status).toBe('PUBLISH_FAILED');
      await send(expiring).expect(200).expect(({ body }) => expect(body.data.jobId).toBe(jobId));
      await authPost('/api/v1/jobs/' + jobId + '/retry').set('Idempotency-Key', randomUUID())
        .send({ expectedAttempt: 1 }).expect(409).expect(({ body }) => expect(body.data.reason).toBe('PUBLISH_DEADLINE_EXCEEDED'));
      const unclassified = await createDraft(60);
      const unclassifiedJob = (await send(unclassified).expect(202)).body.data.jobId;
      // 保留旧作业的未分类错误作为兼容性用例。
      await db!.transaction(async (tx) => {
        await tx.query("UPDATE training_plans SET status='PUBLISH_FAILED' WHERE id=?", [unclassified.id]);
        await tx.query(`UPDATE async_jobs SET status='FAILED',last_error_code='PROCESSING_FAILED',
          next_dispatch_at=NULL,finished_at=UTC_TIMESTAMP(3) WHERE id=?`, [unclassifiedJob]);
      });
      await authGet('/api/v1/jobs').query({ planId: unclassified.id, status: 'FAILED' }).expect(200)
        .expect(({ body }) => expect(body.data.items).toMatchObject([{ id: unclassifiedJob, retryable: false, allowedCommands: [] }]));
      await authPost('/api/v1/jobs/batch-retry').set('Idempotency-Key', randomUUID())
        .send({ items: [{ jobId: unclassifiedJob, expectedAttempt: 1 }] }).expect(200)
        .expect(({ body }) => expect(body.data.items).toMatchObject([{ outcome: 'REJECTED', reason: 'STATE_CONFLICT' }]));
      const retrying = await createDraft(60);
      const competingRetry = await createDraft(60);
      const dispatcherRedis = await app!.get(PublishQueue)['queue']!.client;
      let retryJob: string;
      let competingRetryJob: string;
      // 仅断开应用的派发连接，保留真实 Redis、Worker 和其他测试连接。
      dispatcherRedis.disconnect();
      try {
        retryJob = (await send(retrying).expect(202)).body.data.jobId;
        competingRetryJob = (await send(competingRetry).expect(202)).body.data.jobId;
        expect(await finish(retryJob, 'FAILED', editor, 20000)).toMatchObject({
          failureReason: 'DISPATCH_EXHAUSTED', attempt: 1, retryable: true, successCount: 0,
        });
        expect(await db!.query('SELECT dispatch_failures FROM async_jobs WHERE id=?', [retryJob]))
          .toEqual([{ dispatch_failures: 3 }]);
        expect(await finish(competingRetryJob, 'FAILED', editor, 20000)).toMatchObject({
          failureReason: 'DISPATCH_EXHAUSTED', attempt: 1, retryable: true,
        });
      } finally {
        await dispatcherRedis.connect();
      }
      await authGet('/api/v1/jobs').query({ planId: retrying.id, status: 'FAILED' }).expect(200)
        .expect(({ body }) => expect(body.data.items).toMatchObject([{ id: retryJob, retryable: true, allowedCommands: ['RETRY'] }]));
      const { revision } = (await authGet(competingRetry.url).expect(200)).body.data;
      const retryRace = await Promise.all([cancel(competingRetry.url, revision), authPost('/api/v1/jobs/' + competingRetryJob + '/retry')
        .set('Idempotency-Key', randomUUID()).send({ expectedAttempt: 1 })]);
      if (retryRace[0].status === 200) {
        expect(retryRace[1].status).toBe(409);
        expect((await authGet('/api/v1/jobs/' + competingRetryJob)).body.data).toMatchObject({ status: 'FAILED', attempt: 1 });
      } else {
        expect(retryRace.map(({ status }) => status)).toEqual([409, 202]);
        expect((await authGet(competingRetry.url)).body.data.status).toBe('PUBLISHING');
      }
      const retryKey = randomUUID();
      const batch = () => authPost('/api/v1/jobs/batch-retry').set('Idempotency-Key', retryKey);
      const ready = { jobId: retryJob, expectedAttempt: 1 };
      await batch().send({ items: [ready, { ...ready, jobId: retryJob.toUpperCase() }] }).expect(422);
      const [jobRead] = await db!.query("SELECT id FROM permissions WHERE code='job:read'");
      await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [editorRole.id, jobRead.id]);
      try {
        await authGet('/api/v1/jobs/' + retryJob).expect(403);
        await authPost('/api/v1/jobs/' + retryJob + '/retry').set('Idempotency-Key', retryKey)
          .send({ expectedAttempt: 1 }).expect(202).expect(({ body }) =>
            expect(body.data).toEqual({ id: retryJob, status: 'RETRY_PENDING', attempt: 2 }));
      } finally {
        await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [editorRole.id, jobRead.id]);
      }
      const items = [ready, { jobId, expectedAttempt: 1 }, { jobId: queued.jobId, expectedAttempt: 1 }];
      await batch().send({ items }).expect(200).expect(({ body }) => expect(body.data.items).toMatchObject([
        { jobId: retryJob, outcome: 'REPLAYED', attempt: 2 }, { jobId, outcome: 'REJECTED', reason: 'PUBLISH_DEADLINE_EXCEEDED' },
        { jobId: queued.jobId, outcome: 'REJECTED', reason: 'NOT_FOUND' },
      ]));
      await batch().send({ items }).expect(200)
        .expect(({ body }) => expect(body.data.items[0]).toMatchObject({ outcome: 'REPLAYED', attempt: 2 }));
      await batch().send({ items: [{ ...ready, expectedAttempt: 2 }] }).expect(200)
        .expect(({ body }) => expect(body.data.items[0]).toMatchObject({ outcome: 'REJECTED', reason: 'IDEMPOTENCY_KEY_REUSED' }));
      const expiredPlan = (await authGet(expiring.url).expect(200)).body.data;
      await authGet(profilePath, learnerToken).expect(200)
        .expect(({ body }) => expect(body.data.items.some(({ plan: row }: { plan: { id: string } }) => row.id === expiring.id)).toBe(false));
      expect(expiredPlan.allowedCommands).toContain('CANCEL');
      await cancel(expiring.url, expiredPlan.revision).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
        status: 'CANCELLED', cancellationReason: '停止本次培训', jobId, memberCount: 2, allowedCommands: [],
      }));
      await authGet(profilePath + '/plans/' + expiring.id + '/tasks', learnerToken).expect(404);
      await authGet('/api/v1/analytics/training', statisticsReader).query({ planId: expiring.id }).expect(200)
        .expect(({ body }) => expect(body.data).toMatchObject({ overall: { memberCount: 0, completionRate: null }, rows: [] }));
      await authGet('/api/v1/jobs/' + jobId).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
        status: 'FAILED', failureReason: 'PUBLISH_DEADLINE_EXCEEDED', retryable: false, attempt: 1,
      }));
      await send(expiring).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ status: 'CANCELLED', jobId }));
      await send(expiring, 2, randomUUID()).expect(409).expect(({ body }) => expect(body.data.reason).toBe('STATE_CONFLICT'));
      await authPost('/api/v1/jobs/' + jobId + '/retry').set('Idempotency-Key', randomUUID()).send({ expectedAttempt: 1 })
        .expect(409).expect(({ body }) => expect(body.data.reason).toBe('STATE_CONFLICT'));
      expect(await db!.query(`SELECT r.id FROM training_results r JOIN learning_instances i ON i.id=r.instance_id
        JOIN plan_members m ON m.id=i.plan_member_id WHERE m.plan_id=?`, [expiring.id])).toEqual([]);
      await queue.resume();
      expect(await finish(retryJob, 'SUCCEEDED')).toMatchObject({ successCount: 2, attempt: 2 });
      expect(await db!.query('SELECT dispatch_failures FROM async_jobs WHERE id=?', [retryJob]))
        .toEqual([{ dispatch_failures: 0 }]);

      const readingOnly = await createDraft(60);
      const readingJob = (await send(readingOnly).expect(202)).body.data.jobId;
      expect(await finish(readingJob, 'SUCCEEDED')).toMatchObject({ successCount: 2 });
      const readingPlan = (await authGet(readingOnly.url).expect(200)).body.data;
      expect(readingPlan.status).toBe('ACTIVE');
      expect(readingPlan.reviewUntil).toBe(readingPlan.dueAt);
      const [{ cutoff }]: { cutoff: Date }[] = await db!.query(
        'SELECT activated_at+INTERVAL 1000 MICROSECOND AS cutoff FROM training_plans WHERE id=?', [readingOnly.id],
      );
      await db!.query('UPDATE training_plans SET due_at=?,review_until=? WHERE id=?', [cutoff, cutoff, readingOnly.id]);
      const learningClock = jest.spyOn(app!.get(LearningService) as unknown as { now(): Promise<Date> }, 'now');
      const analyticsClock = jest.spyOn(app!.get(AnalyticsService) as unknown as { now(): Promise<Date> }, 'now');
      const readingTodos = () => authGet('/api/v1/workbench/todos').query({ planId: readingOnly.id }).expect(200);
      const readingStats = () => authGet('/api/v1/analytics/training', statisticsReader).query({ planId: readingOnly.id }).expect(200);
      const closeReading = () => authPost(readingOnly.url + '/close').send({ revision: readingPlan.revision });
      const setCutoff = (offset: number) => {
        const now = new Date(cutoff.getTime() + offset);
        learningClock.mockResolvedValue(now);
        analyticsClock.mockResolvedValue(now);
      };
      try {
        setCutoff(-1);
        expect((await readingTodos()).body.data).toMatchObject({ pendingReviews: 0, expiredReviews: 0, pendingClosures: 0 });
        expect((await readingStats()).body.data.overall).toMatchObject({ overdueCount: 0, notGraduatedCount: 0 });
        await closeReading().expect(409);
        for (const offset of [0, 1]) {
          setCutoff(offset);
          expect((await readingTodos()).body.data).toMatchObject({ pendingReviews: 0, expiredReviews: 0, pendingClosures: 1 });
          expect((await readingStats()).body.data.overall).toMatchObject({
            overdueCount: 2, overdueReviewOpenCount: 0, overdueAwaitingArchiveCount: 2, notGraduatedCount: 0,
          });
        }
        const readingExport = (await authPost(exportPath, scopedResultExporter).set('Idempotency-Key', randomUUID())
          .send({ filter: { planId: readingOnly.id, metric: 'OVERDUE_AWAITING_ARCHIVE' } }).expect(202)).body.data.jobId;
        const file = await waitExport(readingExport, scopedResultExporter, 'SUCCEEDED');
        expect(file.successCount).toBe(2);
        await authGet('/api/v1/files/' + file.resultFileId + '/download', scopedResultExporter).expect(200)
          .expect(({ body }) => expect((body as Buffer).toString('utf8').match(/逾期 · 待归档/g)).toHaveLength(2));
        setCutoff(0);
        await closeReading().expect(200).expect(({ body }) => expect(body.data.status).toBe('CLOSED'));
        expect((await readingTodos()).body.data).toMatchObject({ pendingReviews: 0, expiredReviews: 0, pendingClosures: 0 });
        expect((await readingStats()).body.data.overall).toMatchObject({ overdueCount: 0, notGraduatedCount: 2 });
        const [archived] = await db!.query(`SELECT COUNT(*) AS total FROM training_results r JOIN learning_instances i ON i.id=r.instance_id
          JOIN plan_members m ON m.id=i.plan_member_id WHERE m.plan_id=? AND r.outcome='NOT_GRADUATED' AND r.recorded_at=?`,
        [readingOnly.id, cutoff]);
        expect(Number(archived.total)).toBe(2);
      } finally {
        analyticsClock.mockRestore();
        learningClock.mockRestore();
      }

      const worker = app!.get(PublishQueue);
      const processBatch = worker['batch'].bind(worker);
      const temporary = await createDraft(60);
      const exhausted = await createDraft(60);
      const faults = new Map([[temporary.id, 1], [exhausted.id, 3]]);
      const injectDeadlock = jest.spyOn(worker as unknown as { batch: typeof processBatch }, 'batch')
        .mockImplementation(async (tx, job) => {
          const remaining = faults.get(job.planId) ?? 0;
          // 首批已提交后，在真实 Worker 事务中注入与 MySQL 死锁相同的驱动错误。
          if (job.status === 'RUNNING' && remaining) {
            faults.set(job.planId, remaining - 1);
            throw new QueryFailedError('SELECT ... FOR UPDATE', [], Object.assign(new Error('deadlock'), { code: 'ER_LOCK_DEADLOCK' }));
          }
          return processBatch(tx, job);
        });
      try {
        const autoJob = (await send(temporary).expect(202)).body.data.jobId;
        expect(await finish(autoJob, 'SUCCEEDED')).toMatchObject({ id: autoJob, attempt: 1, successCount: 2 });
        expect(faults.get(temporary.id)).toBe(0);

        const exhaustedJob = (await send(exhausted).expect(202)).body.data.jobId;
        expect(await finish(exhaustedJob, 'FAILED')).toMatchObject({
          id: exhaustedJob, failureReason: 'TRANSIENT_DEPENDENCY_FAILURE', attempt: 1, retryable: true, successCount: 2,
        });
        expect(faults.get(exhausted.id)).toBe(0);
        const tasks = () => db!.query(`SELECT lt.id FROM learning_tasks lt JOIN learning_instances i ON i.id=lt.instance_id
          JOIN plan_members m ON m.id=i.plan_member_id WHERE m.plan_id=? ORDER BY lt.id`, [exhausted.id]);
        const checkpoint = await tasks();
        expect(checkpoint).toHaveLength(2);
        await authPost('/api/v1/jobs/' + exhaustedJob + '/retry').set('Idempotency-Key', randomUUID()).send({ expectedAttempt: 1 })
          .expect(202).expect(({ body }) => expect(body.data).toMatchObject({ id: exhaustedJob, attempt: 2 }));
        expect(await finish(exhaustedJob, 'SUCCEEDED')).toMatchObject({ id: exhaustedJob, attempt: 2, successCount: 2 });
        expect(await tasks()).toEqual(checkpoint);
      } finally { injectDeadlock.mockRestore(); }

      await queue.pause();
      const interrupted = await createDraft(60);
      const pending = (await send(interrupted).expect(202)).body.data;
      await db!.query("UPDATE async_jobs SET status = 'RUNNING', next_dispatch_at = NULL, started_at = UTC_TIMESTAMP(3) WHERE id = ?", [pending.jobId]);
      const redisId = pending.jobId + '-1';
      await queue.remove(redisId);
      const waitForScan = async () => {
        await db!.query('UPDATE async_jobs SET next_dispatch_at = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND WHERE id = ?', [pending.jobId]);
        const until = Date.now() + 5000;
        while (Date.now() < until) {
          const [row] = await db!.query('SELECT next_dispatch_at > UTC_TIMESTAMP(3) AS scanned FROM async_jobs WHERE id = ?', [pending.jobId]);
          if (Number(row.scanned)) return;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        throw new Error('Dispatcher did not rescan the interrupted job');
      };
      await waitForScan();
      // A second single-flight scan proves the first scan completed its Redis operation.
      await waitForScan();
      expect(await queue.getJobState(redisId)).toBe('unknown');
      expect((await authGet('/api/v1/jobs/' + pending.jobId).expect(200)).body.data)
        .toMatchObject({ status: 'RUNNING', attempt: 1, successCount: 0 });
    } finally { await queue.resume(); await queue.close(); }

    const supplemental = await courseFixture('UAT-13 补充阅读');
    const secondVersion = await newVersion(supplemental.course.id);
    await http().put(versionPath(secondVersion.id) + '/draft').set('Authorization', editor)
      .send({ revision: 1, title: '补充阅读', content: '阅读正文', summary: '', estimatedMinutes: 0, fileIds: [] }).expect(200);
    await publish(secondVersion.id).send({ revision: 2 }).expect(200);
    const extras = Array.from({ length: 18 }, (_, index) => ({
      userId: randomUUID(), employeeId: randomUUID(), code: 'quick-uat13-' + index,
    }));
    await db!.query('INSERT INTO users (id,username,display_name,password_hash) VALUES ?',
      [extras.map(({ userId, code }) => [userId, code, code, seed.passwordHash])]);
    await db!.query('INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES ?',
      [extras.map(({ employeeId, userId, code }) => [employeeId, code, code, userId, plannerDepartment, positionId])]);
    const cohort = [...ids, ...extras.map(({ employeeId }) => employeeId)];
    const versions = [resource.id, secondVersion.id];
    const acceptance = await createDraft(60, { mode: 'EXPLICIT', ids: cohort }, versions);
    const { jobId: acceptanceJob } = (await send(acceptance).expect(202)).body.data;
    await authGet(acceptance.url).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      memberCount: 20, expectedTaskCount: 40, approvals: [],
    }));
    expect(await finish(acceptanceJob, 'SUCCEEDED')).toMatchObject({ successCount: 20 });
    const delivered: { employeeId: string; type: string; versionId: string }[] = await db!.query(`SELECT m.employee_id AS employeeId,
      t.type,t.course_version_id AS versionId FROM learning_tasks lt JOIN learning_instances i ON i.id=lt.instance_id
      JOIN plan_members m ON m.id=i.plan_member_id JOIN template_tasks t ON t.id=lt.template_task_id
      WHERE m.plan_id=? ORDER BY m.employee_id,t.course_version_id`, [acceptance.id]);
    expect(delivered).toEqual(cohort.sort().flatMap((employeeId) => [...versions].sort()
      .map((versionId) => ({ employeeId, type: 'READ', versionId }))));
  }, 80000);

  it('cancels a draft once with independent permission, revision and a durable reason', async () => {
    const plans = '/api/v1/training-plans';
    const draft = (await authPost(plans).send({ name: '待取消草稿', mode: 'QUICK' }).expect(201)).body.data;
    const path = plans + '/' + draft.id;
    const cancel = (revision: number, reason: string, token = editor) => authPost(path + '/cancel', token).send({ revision, reason });
    expect(draft.allowedCommands).toContain('CANCEL');
    await cancel(1, ' ', editor).expect(422);
    await cancel(1, '非负责人', scopedEditor).expect(404);
    await cancel(2, '过时修订').expect(409).expect(({ body }) => expect(body.data.reason).toBe('VERSION_CONFLICT'));
    const [role] = await db!.query("SELECT id FROM roles WHERE code='category-editor'");
    const [permission] = await db!.query("SELECT id FROM permissions WHERE code='training:plan:cancel'");
    await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [role.id, permission.id]);
    try {
      await authGet(path).expect(200).expect(({ body }) => expect(body.data.allowedCommands).not.toContain('CANCEL'));
      await cancel(1, '缺少取消权限').expect(403);
    } finally {
      await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [role.id, permission.id]);
    }
    const commands = await Promise.all([cancel(1, '  计划调整  '), cancel(1, '  计划调整  ')]);
    expect(commands.map(({ status }) => status).sort()).toEqual([200, 409]);
    const accepted = commands.find(({ status }) => status === 200)!.body;
    expect(accepted.data).toMatchObject({ status: 'CANCELLED', revision: 2, cancellationReason: '计划调整', draft: null, allowedCommands: [] });
    await authGet(path).expect(200).expect(({ body }) => expect(body.data).toEqual(accepted.data));
    await cancel(2, '终态不再执行').expect(409);
    const logs = await db!.query(`SELECT request_id AS requestId,safe_detail AS detail FROM audit_logs
      WHERE resource_id=? AND action='TRAINING_PLAN_CANCEL'`, [draft.id]);
    expect(logs).toEqual([{ requestId: accepted.requestId, detail: { previousStatus: 'DRAFT', reason: '计划调整', jobId: null } }]);
  });

  it('exposes employee import jobs only to authorized employee managers', async () => {
    const imports = '/api/v1/jobs/employee-import';
    await authGet(imports, employeeImporter).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ total: 0, items: [] }));
    await authGet(imports, reader).expect(403);
  });

  (redisTestUrl ? it : it.skip)('imports Excel rows once, reports partial failures, and resumes past committed checkpoints', async () => {
    const path = '/api/v1/jobs/employee-import';
    const positionId = randomUUID(), external = randomUUID(), inactive = randomUUID();
    await db!.query('INSERT INTO positions (id,code,name) VALUES (?,?,?)', [positionId, 'IMPORT-TEST', '导入测试岗位']);
    await db!.query("INSERT INTO positions (id,code,name,status) VALUES (?,?,?,'INACTIVE')", [inactive, 'IMPORT-INACTIVE', '停用岗位']);
    await db!.query('INSERT INTO departments (id,name) VALUES (?,?)', [external, '其他部门']);
    const book = new Workbook();
    book.addWorksheet(importSheet).addRows([importHeader, ['00001', '新增员工', plannerDepartment, positionId],
      ['00001', '重复工号', plannerDepartment, positionId], ['00002', '范围外员工', external, positionId],
      ['00003', '停用岗位', plannerDepartment, inactive], [{ formula: '1+1', result: 2 }, '公式工号', plannerDepartment, positionId]]);
    const bytes = Buffer.from(await book.xlsx.writeBuffer());
    const upload = (token: string, file = bytes) => authPost('/api/v1/files', token).field('purpose', 'EMPLOYEE_IMPORT')
      .attach('file', file, { filename: 'employees.xlsx', contentType: workbookMime });
    await authGet(path + '/template', scopedImporter).expect(200).expect('Content-Disposition', /attachment/);
    await upload(reader).expect(403);
    await upload(scopedImporter, Buffer.from('invalid')).expect(422);
    const fileId = (await upload(scopedImporter).expect(201)).body.data.id;
    const key = randomUUID();
    const submit = (token: string, id = fileId, command = key) =>
      authPost(path, token).set('Idempotency-Key', command).send({ fileId: id });
    await submit(otherImporter).expect(404);
    const queue = new Queue(importQueueName, { prefix: schema, connection: publishConnection(redisTestUrl!) });
    try {
      await queue.pause();
      const jobId = (await submit(scopedImporter).expect(202)).body.data.jobId;
      await submit(scopedImporter).expect(200).expect(({ body }) => expect(body.data.jobId).toBe(jobId));
      await submit(scopedImporter, randomUUID()).expect(409);
      await submit(scopedImporter, fileId, randomUUID()).expect(200).expect(({ body }) => expect(body.data.jobId).toBe(jobId));
      await authGet(path + '/' + jobId, otherImporter).expect(404);
      await authGet(path + '/' + jobId, employeeImporter).expect(200);
      // 模拟首行与检查点已提交后进程中断，下一轮必须从第二行开始。
      await db!.query('INSERT INTO employees (id,employee_no,display_name,dept_id,position_id) VALUES (?,?,?,?,?)',
        [randomUUID(), '00001', '新增员工', plannerDepartment, positionId]);
      await db!.query("INSERT INTO job_items (id,job_id,item_key,status,updated_at) VALUES (?,?,'2','SUCCEEDED',UTC_TIMESTAMP(3))",
        [randomUUID(), jobId]);
      await db!.query(`UPDATE async_jobs SET status='RUNNING',attempt=2,started_at=UTC_TIMESTAMP(3),
        next_dispatch_at=UTC_TIMESTAMP(3),expected_count=5,success_count=1 WHERE id=?`, [jobId]);
      await queue.resume();
      let done: { status: string; errorFileId: string } | undefined;
      for (let spin = 0; spin < 100; spin++) {
        const { body } = await authGet(path + '/' + jobId, scopedImporter).expect(200);
        done = body.data;
        if (done && ['SUCCEEDED', 'PARTIAL_SUCCESS', 'FAILED'].includes(done.status)) break;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      expect(done).toMatchObject({ status: 'PARTIAL_SUCCESS', attempt: 3, expectedCount: 5, successCount: 1, failedCount: 4 });
      await authPost(path + '/' + jobId + '/retry', scopedImporter).send({ expectedAttempt: 3 }).expect(409);
      const reportPath = '/api/v1/files/' + done?.errorFileId + '/download';
      await authGet(reportPath, otherImporter).expect(404);
      const { body: reportBytes } = await authGet(reportPath, scopedImporter).expect(200);
      const report = new Workbook();
      await report.xlsx.read(Readable.from([reportBytes]));
      expect(report.getWorksheet('失败明细')?.getColumn(6).values.slice(2)).toEqual([
        '工号已存在', '部门超出导入授权', '部门或岗位不存在或已停用', '工号、姓名、部门或岗位格式不正确',
      ]);
      expect(await db!.query("SELECT employee_no,display_name FROM employees WHERE employee_no IN ('00001','00002','00003')"))
        .toEqual([{ employee_no: '00001', display_name: '新增员工' }]);

      const correction = report.getWorksheet(importSheet)!;
      correction.getRow(2).values = ['00004', '修正后导入', plannerDepartment, positionId];
      for (let line = 3; line <= 5; line++) correction.getRow(line).values = [];
      const correctedBytes = Buffer.from(await report.xlsx.writeBuffer());
      const correctionFileId = (await upload(scopedImporter, correctedBytes).expect(201)).body.data.id;
      await queue.pause();
      const corrected = (await submit(scopedImporter, correctionFileId, randomUUID()).expect(202)).body.data.jobId;
      await db!.query(`UPDATE async_jobs SET status='FAILED',finished_at=UTC_TIMESTAMP(3),next_dispatch_at=NULL,
        last_error_code='DISPATCH_EXHAUSTED' WHERE id=?`, [corrected]);
      await authPost(path + '/' + corrected + '/retry', scopedImporter).send({ expectedAttempt: 1 }).expect(202)
        .expect(({ body }) => expect(body.data).toMatchObject({ jobId: corrected, attempt: 2 }));
      await queue.resume();
      let correctedStatus: unknown;
      for (let spin = 0; spin < 100; spin++) {
        const { body } = await authGet(path + '/' + corrected, scopedImporter).expect(200);
        correctedStatus = body.data;
        if (['SUCCEEDED', 'PARTIAL_SUCCESS', 'FAILED'].includes(body.data.status)) break;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      expect(correctedStatus).toMatchObject({ status: 'SUCCEEDED', attempt: 2, expectedCount: 1, successCount: 1 });
      expect(await db!.query("SELECT display_name FROM employees WHERE employee_no='00004'"))
        .toEqual([{ display_name: '修正后导入' }]);
      const [grant] = await db!.query(`SELECT r.id AS roleId,p.id AS permissionId FROM roles r
        JOIN permissions p ON p.code='employee:manage' WHERE r.code='employee-scoped-importer'`);
      await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [grant.roleId, grant.permissionId]);
      try { await authGet(reportPath, scopedImporter).expect(403); }
      finally { await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [grant.roleId, grant.permissionId]); }
    } finally {
      try { await queue.resume(); } finally { await queue.close(); }
    }
  }, 45_000);

  it('clears expired export files beyond an undeletable page and preserves live files', async () => {
    const [user] = await db!.query("SELECT id FROM users WHERE username='result-exporter'");
    const directory = join(fileDirectory, schema, 'result-exports');
    await mkdir(directory, { recursive: true });
    const object = (index: number) => '00000000-0000-4000-8000-' + String(index).padStart(12, '0');
    const undeletable = Array.from({ length: 100 }, (_, index) => object(index));
    const blocked = object(100), live = object(101), orphan = object(102) + '.part';
    // 同名目录使 unlink 确定失败，覆盖清理首页连续失败的场景。
    await Promise.all(undeletable.map((id) => mkdir(join(directory, id))));
    await Promise.all([blocked, live, orphan].map((name) => writeFile(join(directory, name), 'x')));
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await utimes(join(directory, orphan), old, old);
    const rows = [...undeletable, blocked, live].map((id) => [id, user.id, id, 'fixture.csv', 'text/csv', 1,
      'RESULT_EXPORT', id === blocked ? 'BLOCKED' : 'AVAILABLE', id === live ? new Date(Date.now() + 60_000) : old]);
    await db!.query(`INSERT INTO files (id,owner_id,object_key,original_name,mime,size_bytes,purpose,status,expires_at) VALUES ?`, [rows]);
    await app!.get(ResultExportWorker)['cleanup']();
    expect(await db!.query('SELECT id,status FROM files WHERE id IN (?) ORDER BY id', [[undeletable[0], blocked, live]])).toEqual([
      { id: undeletable[0], status: 'AVAILABLE' }, { id: blocked, status: 'EXPIRED' }, { id: live, status: 'AVAILABLE' },
    ]);
    await expect(readFile(join(directory, blocked))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(directory, orphan))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(directory, live), 'utf8')).resolves.toBe('x');
  });

  it('freezes the checked list and resource in a phased plan, then enforces approval scope, deadlines and one decision per round', async () => {
    const path = '/api/v1/training-plans';
    const [approver] = await db!.query("SELECT id FROM users WHERE username = 'plan-approver'");
    const [limited] = await db!.query("SELECT id FROM users WHERE username = 'scoped-plan-approver'");
    const [owner] = await db!.query("SELECT id FROM users WHERE username = 'category-editor'");
    const employeeId = randomUUID(), userId = randomUUID(), position = randomUUID(), department = randomUUID();
    await db!.query("INSERT INTO users (id,username,password_hash,display_name) SELECT ?, 'freeze-employee', password_hash, '冻结员工' FROM users WHERE id = ?", [userId, owner.id]);
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?, 'freeze-position', '冻结岗位')", [position]);
    await db!.query("INSERT INTO departments (id,name) VALUES (?, '冻结部门')", [department]);
    await db!.query(`INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id,created_at)
      VALUES (?, 'FREEZE-1', '冻结员工', ?, ?, ?, UTC_TIMESTAMP(3))`, [employeeId, userId, department, position]);
    const { course } = await courseFixture('审批引用资料');
    const resource = await newVersion(course.id);
    await http().put(versionPath(resource.id) + '/draft').set('Authorization', editor)
      .send({ revision: 1, title: '审批引用资料', content: '阅读正文', summary: '', estimatedMinutes: 0, fileIds: [] }).expect(200);
    await publish(resource.id).send({ revision: 2 }).expect(200);
    const templateFields = { name: '审批模板', positionId: null, description: '' };
    const template = (await authPost('/api/v1/templates').send(templateFields).expect(201)).body.data;
    const templateVersion = '/api/v1/template-versions/' + template.versionId;
    await http().put(templateVersion + '/draft').set('Authorization', editor).send({ ...templateFields, revision: 1, stages: [{
      id: randomUUID(), title: '基础', sortOrder: 1, suggestedDays: null,
      tasks: [{ id: randomUUID(), type: 'READ', courseVersionId: resource.id, title: '阅读', sortOrder: 1 }],
    }] }).expect(200);
    await authPost(templateVersion + '/publish').send({ revision: 2 }).expect(200);
    const plan = (await authPost(path).send({ name: '审批计划', mode: 'PHASED' }).expect(201)).body.data;
    const url = path + '/' + plan.id;
    const selection = { mode: 'EXPLICIT', ids: [employeeId] };
    const draft = { name: plan.name, startAt: '2020-01-01T00:00:00Z', dueAt: new Date(Date.now() + 86400000).toISOString(),
      selection, templateVersionId: template.versionId, mentorId: null, reviewGraceDays: 3 };
    const save = (revision: number, approverId: string) => http().put(url + '/draft').set('Authorization', editor)
      .send({ ...draft, revision, approverId }).expect(200);
    const previewFor = async (revision: number) => (await authPost('/api/v1/employees/selection-preview')
      .send({ planId: plan.id, revision, selection }).expect(200)).body.data.previewId;
    const submit = (revision: number, previewId: string) => authPost(url + '/submit').send({ revision, previewId });
    await save(1, owner.id);
    await submit(2, await previewFor(2)).expect(403);
    await save(2, limited.id);
    await submit(3, await previewFor(3)).expect(403);
    await save(3, approver.id);
    const expired = await previewFor(4);
    await db!.query('UPDATE employee_selection_previews SET created_at = UTC_TIMESTAMP(3) - INTERVAL 2 MINUTE, expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE WHERE id = ?', [expired]);
    await submit(4, expired).expect(409).expect(({ body }) => expect(body.data.reason).toBe('PREVIEW_EXPIRED'));
    const stale = await previewFor(4);
    await db!.query("UPDATE departments SET name = '冻结部门调整' WHERE id = ?", [department]);
    await submit(4, stale).expect(409).expect(({ body }) => expect(body.data.reason).toBe('SELECTION_CHANGED'));
    await db!.query("UPDATE employees SET status='INACTIVE' WHERE user_id=?", [approver.id]);
    try {
      await authGet(url + '/assignee-options').query({ kind: 'APPROVER', keyword: 'plan-approver' }).expect(200)
        .expect(({ body }) => expect(body.data.items).toEqual([]));
      await submit(4, await previewFor(4)).expect(422);
      await authGet(url).expect(200).expect(({ body }) => expect(body.data.status).toBe('DRAFT'));
    } finally { await db!.query("UPDATE employees SET status='ACTIVE' WHERE user_id=?", [approver.id]); }
    const first = (await submit(4, await previewFor(4)).expect(200)).body.data;
    expect(first).toMatchObject({ status: 'PENDING', memberCount: 1, revision: 5, draft: null });
    expect(first.reviewUntil).toBe(first.dueAt);
    await authGet('/api/v1/workbench/todos', approverOnly).query({ planId: plan.id, deptId: department }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ pendingApprovals: 1, pendingReviews: 0, expiredReviews: 0, pendingClosures: 0 }));
    await authGet('/api/v1/workbench/todos', scopedApprover).query({ planId: plan.id }).expect(200)
      .expect(({ body }) => expect(body.data.pendingApprovals).toBe(0));
    await authGet('/api/v1/plan-approvals', approverOnly).query({ planId: plan.id, deptId: plannerDepartment }).expect(200)
      .expect(({ body }) => expect(body.data.total).toBe(0));
    const [snapshot] = await db!.query('SELECT dept_snapshot_name AS deptSnapshotName FROM plan_members WHERE plan_id = ?', [plan.id]);
    expect(snapshot.deptSnapshotName).toBe('冻结部门调整');
    await authGet(url + '/members', approverOnly).expect(200)
      .expect(({ body }) => expect(body.data.items[0]).toMatchObject({ employeeId, deptSnapshotName: '冻结部门调整', totalCount: 1 }));
    await authGet('/api/v1/plan-approvals', approverOnly).expect(200)
      .expect(({ body }) => expect(body.data.items[0]).toMatchObject({ id: plan.id, allowedCommands: ['APPROVE', 'REJECT'] }));
    await authGet(url, scopedApprover).expect(404);
    await authPost(url + '/approve').send({ revision: 5 }).expect(403);
    await authPost(url + '/reject', approverOnly).send({ revision: 5, reason: '补充材料' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'DRAFT', revision: 6, draft: null }));
    await db!.query("UPDATE training_plans SET name = '负责人编辑中的方案' WHERE id = ?", [plan.id]);
    await authGet(url, approverOnly).expect(404);
    await authGet('/api/v1/plan-approvals', approverOnly).query({ group: 'HISTORY', planId: plan.id }).expect(200)
      .expect(({ body }) => expect(body.data.items[0]).toMatchObject({ name: plan.name, allowedCommands: [] }));
    await authGet('/api/v1/plan-approvals', approverOnly).query({ group: 'HISTORY', keyword: '编辑中的方案' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
    await authGet('/api/v1/plan-approvals', approverOnly).query({ group: 'HISTORY', keyword: plan.name }).expect(200)
      .expect(({ body }) => expect(body.data.items[0].id).toBe(plan.id));
    await db!.query('UPDATE training_plans SET name = ? WHERE id = ?', [plan.name, plan.id]);
    const second = (await submit(6, await previewFor(6)).expect(200)).body.data;
    expect(second.approvals.map(({ action }: { action: string }) => action)).toEqual(['SUBMIT','REJECT','SUBMIT']);
    const other = (await authPost(path).send({ name: '批准后取消', mode: 'PHASED' }).expect(201)).body.data;
    const otherUrl = path + '/' + other.id;
    await http().put(otherUrl + '/draft').set('Authorization', editor).send({ ...draft, name: other.name, revision: 1, approverId: approver.id }).expect(200);
    const otherPreview = (await authPost('/api/v1/employees/selection-preview')
      .send({ planId: other.id, revision: 2, selection }).expect(200)).body.data.previewId;
    await authPost(otherUrl + '/submit').send({ revision: 2, previewId: otherPreview }).expect(200);
    await authPost(otherUrl + '/approve', approverOnly).send({ revision: 3 }).expect(200);
    const [ownerRole] = await db!.query("SELECT id FROM roles WHERE code='category-editor'");
    const [cancelPermission] = await db!.query("SELECT id FROM permissions WHERE code='training:plan:cancel'");
    const limitedRole = randomUUID(), limitedGrant = randomUUID();
    await db!.query("INSERT INTO roles (id,code,name) VALUES (?, 'cancel-scope-test', '取消权限隔离')", [limitedRole]);
    await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [limitedRole, cancelPermission.id]);
    await db!.query('INSERT INTO user_roles (id,user_id,role_id) VALUES (?,?,?)', [limitedGrant, owner.id, limitedRole]);
    await db!.query("INSERT INTO role_scopes (id,user_role_id,scope_type,department_id) VALUES (?,?,'DEPARTMENT',?)",
      [randomUUID(), limitedGrant, plannerDepartment]);
    await db!.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id=?', [ownerRole.id, cancelPermission.id]);
    try {
      await authGet(otherUrl).expect(200).expect(({ body }) => expect(body.data.allowedCommands).not.toContain('CANCEL'));
      await authPost(otherUrl + '/cancel').send({ revision: 4, reason: '范围外取消被拒绝' }).expect(403);
    } finally {
      await db!.query('INSERT INTO role_permissions (role_id,permission_id) VALUES (?,?)', [ownerRole.id, cancelPermission.id]);
    }
    await authPost(otherUrl + '/cancel').send({ revision: 4, reason: '批准后取消' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'CANCELLED', cancellationReason: '批准后取消',
        memberCount: 1, approvals: [{ action: 'SUBMIT' }, { action: 'APPROVE' }] }));

    const withdrawn = (await authPost(path).send({ name: '撤回后取消', mode: 'PHASED' }).expect(201)).body.data;
    const withdrawnUrl = path + '/' + withdrawn.id;
    const saveWithdrawn = (revision: number, selected: typeof selection | null) => http().put(withdrawnUrl + '/draft').set('Authorization', editor)
      .send({ ...draft, name: withdrawn.name, revision, selection: selected, approverId: approver.id });
    await saveWithdrawn(1, selection).expect(200);
    const withdrawnPreview = (await authPost('/api/v1/employees/selection-preview')
      .send({ planId: withdrawn.id, revision: 2, selection }).expect(200)).body.data.previewId;
    await authPost(withdrawnUrl + '/submit').send({ revision: 2, previewId: withdrawnPreview }).expect(200);
    await authPost(withdrawnUrl + '/withdraw').send({ revision: 3, reason: '调整当前名单' }).expect(200);
    await saveWithdrawn(4, null).expect(200);
    await authGet(withdrawnUrl + '/members').expect(200).expect(({ body }) => expect(body.data.total).toBe(0));
    await authPost(withdrawnUrl + '/cancel').send({ revision: 5, reason: '撤回后取消' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'CANCELLED', memberCount: 1 }));
    const readHistoricalMembers = () => authGet(withdrawnUrl + '/members');
    await readHistoricalMembers().expect(200).expect(({ body }) => expect(body.data).toMatchObject({
      total: 1, items: [{ employeeId, completedCount: 0, totalCount: 0 }],
    }));
    const [ownerScope] = await db!.query(`SELECT s.id FROM role_scopes s JOIN user_roles ur ON ur.id=s.user_role_id
      WHERE ur.user_id=? AND ur.role_id=? AND s.scope_type='ALL'`, [owner.id, ownerRole.id]);
    await db!.query("UPDATE role_scopes SET scope_type='DEPARTMENT',department_id=? WHERE id=?", [plannerDepartment, ownerScope.id]);
    try {
      await authGet(withdrawnUrl).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ status: 'CANCELLED', memberCount: 0 }));
      await readHistoricalMembers().expect(403);
    } finally {
      await db!.query("UPDATE role_scopes SET scope_type='ALL',department_id=NULL WHERE id=?", [ownerScope.id]);
    }
    await unpublish(resource.id).send({ revision: 3, reason: '课程更新' }).expect(200);
    const decide = () => authPost(url + '/approve', approverOnly).send({ revision: 7 });
    const responses = await Promise.all(Array.from({ length: 20 }, () => decide()));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, ...Array<number>(19).fill(409)]);
    await authGet(url).expect(200).expect(({ body }) => {
      expect(body.data).toMatchObject({ status: 'APPROVED', revision: 8 });
      expect(body.data.approvals.filter(({ action }: { action: string }) => action === 'APPROVE')).toHaveLength(1);
    });
    await authPost(url + '/withdraw').send({ revision: 8, reason: '修订计划' }).expect(200);
    await submit(9, await previewFor(9)).expect(409).expect(({ body }) => expect(body.data.reason).toBe('RESOURCE_UNAVAILABLE'));
    await db!.query("UPDATE training_plans SET status='PENDING', submitted_revision=7, due_at=UTC_TIMESTAMP(3), review_until=UTC_TIMESTAMP(3) WHERE id = ?", [plan.id]);
    await authPost(url + '/approve', approverOnly).send({ revision: 9 }).expect(409)
      .expect(({ body }) => expect(body.data.reason).toBe('REVIEW_WINDOW_CLOSED'));
    await authGet('/api/v1/plan-approvals', approverOnly).query({ group: 'PENDING' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
    await authGet('/api/v1/workbench/todos', approverOnly).query({ planId: plan.id }).expect(200)
      .expect(({ body }) => expect(body.data.pendingApprovals).toBe(0));
    const pending = (await authGet(url).expect(200)).body.data;
    await authPost(url + '/cancel').send({ revision: pending.revision, reason: '审批窗口已关闭' }).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'CANCELLED', approvals: pending.approvals, memberCount: 1 }));
    await authGet(url + '/members', approverOnly).expect(200)
      .expect(({ body }) => expect(body.data.items[0].employeeId).toBe(employeeId));
  });

  it('freezes template versions, copies stable definitions to new IDs, and detects course downlisting', async () => {
    const path = '/api/v1/templates';
    const { course } = await courseFixture('培养任务');
    const resource = await newVersion(course.id);
    await http().put(versionPath(resource.id) + '/draft').set('Authorization', editor)
      .send({ revision: 1, title: '阅读资源', summary: '', content: '# 正文', estimatedMinutes: 5, fileIds: [] }).expect(200);
    await publish(resource.id).send({ revision: 2 }).expect(200);
    const fields = { name: '新人培养', positionId: null, description: '' };
    await authPost(path, reader).send(fields).expect(403);
    await authPost(path, scopedEditor).send(fields).expect(403);
    const created = (await authPost(path).send(fields).expect(201)).body.data;
    const version = '/api/v1/template-versions/' + created.versionId;
    const stage = { id: randomUUID(), title: '入职第一天', sortOrder: 1, suggestedDays: null, tasks: [
      { id: randomUUID(), type: 'READ', title: '阅读规范', sortOrder: 1, courseVersionId: resource.id },
      { id: randomUUID(), type: 'PRACTICE', title: '配置环境', sortOrder: 2, instructions: '安装工具', acceptanceCriteria: '运行通过' },
    ] };
    const save = (id = created.versionId) => http().put('/api/v1/template-versions/' + id + '/draft').set('Authorization', editor);
    await authPost(version + '/publish').send({ revision: 1 }).expect(422);
    await save().send({ ...fields, revision: 1, stages: [{ ...stage, sortOrder: 2 }] }).expect(422);
    await save().send({ ...fields, revision: 1, stages: [stage] }).expect(200);
    await save().send({ ...fields, revision: 1, stages: [stage] }).expect(409);
    const released = (await authPost(version + '/publish').send({ revision: 2 }).expect(200)).body.data;
    expect(released).toMatchObject({ status: 'PUBLISHED', revision: 3, stages: [stage] });
    await save().send({ ...fields, revision: 3, stages: [] }).expect(409);
    const listed = (await authGet(path).query({ keyword: fields.name }).expect(200)).body.data.items;
    expect(listed).toEqual([expect.objectContaining({ id: created.templateId, usableForNewPlan: true })]);
    const importPath = path + '/draft-import';
    const recovered = { ...fields, name: '冲突恢复副本', stages: [stage] };
    await authPost(importPath, scopedEditor).send(recovered).expect(403);
    await authPost(importPath).send({ ...recovered, stages: [{ ...stage, sortOrder: 2 }] }).expect(422);
    await authGet(path).query({ keyword: recovered.name }).expect(200)
      .expect(({ body }) => expect(body.data.total).toBe(0));
    const imported = (await authPost(importPath).send(recovered).expect(201)).body.data;
    expect(imported.templateId).not.toBe(created.templateId);
    await authGet('/api/v1/template-versions/' + imported.versionId).expect(200).expect(({ body }) => {
      expect(body.data).toMatchObject({ status: 'DRAFT', revision: 1, name: recovered.name });
      expect(body.data.stages[0]).toMatchObject({ id: expect.not.stringMatching(stage.id), tasks: [
        { id: expect.not.stringMatching(stage.tasks[0].id), courseVersionId: resource.id },
        { id: expect.not.stringMatching(stage.tasks[1].id), acceptanceCriteria: '运行通过' },
      ] });
    });
    await unpublish(resource.id).send({ revision: 3, reason: '课程内容更新' }).expect(200);
    const after = (await authGet(path).query({ keyword: fields.name }).expect(200)).body.data.items;
    expect(after[0]).toMatchObject({ usableForNewPlan: false, unavailableResourceVersionIds: [resource.id] });
    expect((await authGet(version).expect(200)).body.data).toEqual(released);
    const copy = (await authPost(`${path}/${created.templateId}/versions`)
      .send({ sourceVersionId: created.versionId }).expect(201)).body.data;
    const copyPath = '/api/v1/template-versions/' + copy.versionId;
    const draft = (await authGet(copyPath).expect(200)).body.data;
    expect(draft).toMatchObject({ versionNo: 2, revision: 1, status: 'DRAFT' });
    expect(draft.stages[0].id).not.toBe(stage.id);
    expect(draft.stages[0].tasks[0]).toMatchObject({ id: expect.not.stringMatching(stage.tasks[0].id), courseVersionId: resource.id });
    const [readTask, practiceTask] = draft.stages[0].tasks;
    const existingStage = { ...draft.stages[0], tasks: [{ ...practiceTask, sortOrder: 1 }] };
    const addedStage = { ...draft.stages[0], id: randomUUID(), sortOrder: 2, tasks: [{ ...readTask, sortOrder: 1 }] };
    const saveCopy = (stages: unknown[]) => save(copy.versionId).send({ ...fields, revision: 1, stages });
    await saveCopy([existingStage, { ...addedStage, tasks: [{ ...readTask, id: randomUUID() }] }]).expect(409);
    await saveCopy([existingStage, { ...addedStage, tasks: [addedStage.tasks[0], { ...readTask, id: randomUUID(), sortOrder: 2 }] }]).expect(409);
    await saveCopy([existingStage, addedStage]).expect(200).expect(({ body }) => {
      expect(body.data.stages[1].tasks[0]).toMatchObject({ id: readTask.id, courseVersionId: resource.id });
    });
    await authPost(copyPath + '/publish').send({ revision: 2 }).expect(409);
    await authGet(path + '/course-options').query({ keyword: '阅读资源' }).expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
  });

  it('requires an authorized publisher, current revision, active course and category, and saved nonblank content', async () => {
    const { course, category } = await courseFixture('发布校验');
    const added = await newVersion(course.id);
    await publish(added.id, draftManager).send({ revision: 1 }).expect(403);
    await publish(added.id, publisherOnly).send({ revision: 1 }).expect(422);
    await publish(added.id, scopedEditor).send({ revision: 1 }).expect(403);
    await publish(added.id).send({ revision: 1 }).expect(422);
    await save(added.id).send(draft).expect(200);
    await publish(added.id).send({ revision: 1 }).expect(409)
      .expect(({ body }) => expect(body.data.reason).toBe('VERSION_CONFLICT'));
    await patch(category.id).send({ status: 'INACTIVE' }).expect(200);
    await publish(added.id).send({ revision: 2 }).expect(409);
    await patch(category.id).send({ status: 'ACTIVE' }).expect(200);
    const editCourse = () => http().patch(`${courses}/${course.id}`).set('Authorization', editor);
    await editCourse().send({ status: 'INACTIVE' }).expect(200);
    await publish(added.id).send({ revision: 2 }).expect(409);
    await editCourse().send({ status: 'ACTIVE' }).expect(200);
    await publish(added.id).send({ revision: 2 }).expect(200);
  });

  it('retains old published content, logs the down reason with its request ID, and never republishes a removed version', async () => {
    const { course } = await courseFixture('发布历史');
    const first = await newVersion(course.id);
    await save(first.id).send(draft).expect(200);
    const published = (await publish(first.id).send({ revision: 2 }).expect(200)).body;
    expect(published.data).toMatchObject({ status: 'PUBLISHED', revision: 3, publishedAt: expect.any(String), unpublishedAt: null });
    const copy = await newVersion(course.id, first.id);
    await save(copy.id).send({ ...draft, content: '第二版正文' }).expect(200);
    await publish(copy.id).send({ revision: 2 }).expect(200);
    expect((await authGet(versionPath(first.id), reader).expect(200)).body.data.content).toBe(draft.content);
    await unpublish(first.id, draftManager).send({ revision: 3, reason: '无权' }).expect(403);
    await unpublish(first.id).send({ revision: 3, reason: ' ' }).expect(422);
    const removed = (await unpublish(first.id).send({ revision: 3, reason: ' 内容已更新 ' }).expect(200)).body;
    expect(removed.data).toMatchObject({
      status: 'UNPUBLISHED', revision: 4, publishedAt: published.data.publishedAt, unpublishedAt: expect.any(String), content: draft.content,
    });
    await save(first.id).send({ ...draft, revision: 4 }).expect(409);
    await publish(first.id).send({ revision: 4 }).expect(409);
    await authGet(versionPath(first.id), reader).expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'UNPUBLISHED', content: draft.content }));
    const actor = (await authGet('/api/v1/auth/me').expect(200)).body.data.id;
    const logs = await db!.query(`SELECT actor_id AS actorId, action, request_id AS requestId, safe_detail AS detail
      FROM audit_logs WHERE resource_type = 'COURSE_VERSION' AND resource_id = ? ORDER BY action`, [first.id]);
    expect(logs).toMatchObject([
      { actorId: actor, action: 'PUBLISH', requestId: published.requestId },
      { actorId: actor, action: 'UNPUBLISH', requestId: removed.requestId },
    ]);
    expect(typeof logs[1].detail === 'string' ? JSON.parse(logs[1].detail) : logs[1].detail).toEqual({
      courseId: course.id, fromStatus: 'PUBLISHED', toStatus: 'UNPUBLISHED', revision: 4, reason: '内容已更新',
    });
    await authGet('/api/v1/system/audit-logs', reader).expect(403);
    const audit = await authGet('/api/v1/system/audit-logs').query({ action: 'UNPUBLISH', resourceId: first.id }).expect(200);
    expect(audit.body.data).toMatchObject({ total: 1, items: [{ actorId: actor, resourceId: first.id, requestId: removed.requestId }] });
  });

  it('serializes publish against a simultaneous save of the same revision', async () => {
    const { course } = await courseFixture('发布并发');
    const version = await newVersion(course.id);
    await save(version.id).send(draft).expect(200);
    const [released, edited] = await Promise.all([
      publish(version.id).send({ revision: 2 }),
      save(version.id).send({ ...draft, revision: 2, content: '并发修改的正文' }),
    ]);
    expect([released.status, edited.status].sort()).toEqual([200, 409]);
    const { body: { data } } = await authGet(versionPath(version.id)).expect(200);
    expect(data).toMatchObject(released.status === 200
      ? { status: 'PUBLISHED', revision: 3, content: draft.content }
      : { status: 'DRAFT', revision: 3, content: '并发修改的正文' });
    const [{ total }] = await db!.query('SELECT COUNT(*) AS total FROM audit_logs WHERE resource_id = ?', [version.id]);
    expect(Number(total)).toBe(released.status === 200 ? 1 : 0);
  });

  it('rolls back publication when the audit insert fails', async () => {
    const { course } = await courseFixture('发布审计失败');
    const version = await newVersion(course.id);
    await save(version.id).send(draft).expect(200);
    await db!.query(`CREATE TRIGGER test_audit_failure BEFORE INSERT ON audit_logs FOR EACH ROW
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'simulated audit failure'`);
    try {
      await publish(version.id).send({ revision: 2 }).expect(500);
    } finally {
      await db!.query('DROP TRIGGER test_audit_failure');
    }
    await authGet(versionPath(version.id)).expect(200).expect(({ body }) =>
      expect(body.data).toMatchObject({ status: 'DRAFT', revision: 2, publishedAt: null }));
  });

  it('uploads, binds, copies and authorizes course attachments throughout the version lifecycle', async () => {
    const bytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
    const upload = (token = editor) => authPost('/api/v1/files', token).field('purpose', 'COURSE_RESOURCE');
    await upload(reader).attach('file', bytes, { filename: 'reader.pdf', contentType: 'application/pdf' }).expect(403);
    await upload().attach('file', Buffer.from('not a PDF'), { filename: 'invalid.pdf', contentType: 'application/pdf' }).expect(422);
    await upload().attach('file', Buffer.alloc(5 * 1024 * 1024 + 1), { filename: 'large.pdf', contentType: 'application/pdf' }).expect(413);
    const { body: { data: file } } = await upload().attach('file', bytes, { filename: '课程资料.pdf', contentType: 'application/pdf' }).expect(201);
    expect(file).toMatchObject({ originalName: '课程资料.pdf', mime: 'application/pdf', status: 'AVAILABLE', sizeBytes: bytes.length });
    const filePath = `/api/v1/files/${file.id}`;
    await authGet(filePath, reader).expect(404);
    await authGet(filePath + '/download', reader).expect(404);
    const { course } = await courseFixture('附件课');
    const version = await newVersion(course.id);
    await save(version.id, draftManager).send({ ...draft, fileIds: [file.id] }).expect(422);
    await save(version.id).send({ ...draft, fileIds: [file.id] }).expect(200)
      .expect(({ body }) => expect(body.data.fileIds).toEqual([file.id]));
    await authGet(filePath + '/download', reader).expect(404);
    await authGet(filePath + '/download', draftManager).expect(200);
    const copied = await newVersion(course.id, version.id);
    expect(copied.fileIds).toEqual([file.id]);
    await publish(version.id).send({ revision: 2 }).expect(200);
    await authGet(filePath + '/download', reader).expect(200)
      .expect('Content-Type', 'application/octet-stream')
      .expect('Content-Disposition', /attachment/)
      .expect('Cache-Control', 'private, no-store')
      .expect(({ body }) => expect(body).toEqual(bytes));
    await unpublish(version.id).send({ revision: 3, reason: '保留历史资料' }).expect(200);
    await authGet(filePath + '/download', reader).expect(200);
    await db!.query("UPDATE files SET status = 'BLOCKED' WHERE id = ?", [file.id]);
    await authGet(filePath + '/download', reader).expect(404);
    await publish(copied.id).send({ revision: 1 }).expect(422);
  });

  (redisTestUrl && process.env.ELTD_M3_ACCEPTANCE === 'true' ? it : it.skip)(
    'M3 accepts 1000 employees, recovers a stopped worker and reconciles 8000 tasks', async () => {
      // 普通查询与发布并行时共用持续监听的服务器，避免 Supertest 自动关闭临时端口。
      if (!app!.getHttpServer().listening) await app!.listen(0, '127.0.0.1');
      const [seed] = await db!.query("SELECT id,password_hash AS hash FROM users WHERE username='category-reader'");
      await db!.query("INSERT INTO roles (id,code,name) VALUES (?,'admin','验收运维') ON DUPLICATE KEY UPDATE id=id", [randomUUID()]);
      const [admin] = await db!.query("SELECT id FROM roles WHERE code='admin'");
      const grant = randomUUID(), positionId = randomUUID(), employeeUser = randomUUID();
      await db!.query('INSERT INTO user_roles (id,user_id,role_id) VALUES (?,?,?)', [grant, seed.id, admin.id]);
      await db!.query("INSERT INTO role_scopes (id,user_role_id,scope_type) VALUES (?,?,'ALL')", [randomUUID(), grant]);
      await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'ACCEPTANCE-M3','M3 验收岗位')", [positionId]);
      const ids = Array.from({ length: 1000 }, () => randomUUID()).sort();
      for (let offset = 0; offset < ids.length; offset += 250) {
        const fixtures = ids.slice(offset, offset + 250).map((id, index) => ({
          id, number: offset + index, userId: id === ids[0] ? employeeUser : randomUUID(),
        }));
        await db!.query('INSERT INTO users (id,username,display_name,password_hash) VALUES ?',
          [fixtures.map(({ number, userId }) => [userId, number === 0 ? 'm3-acceptance-learner' : 'm3-acceptance-' + number,
            'M3 验收员工', seed.hash])]);
        await db!.query('INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES ?',
          [fixtures.map(({ id, number, userId }) => [id, 'M3-' + number, 'M3 验收员工', userId, plannerDepartment, positionId])]);
      }
      const login = await app!.get(EltdAuthService).login('M3-0', password);
      const learnerToken = 'Bearer ' + login.accessToken;
      const { course } = await courseFixture('M3 八项课程');
      const courseVersionIds: string[] = [];
      for (let index = 0; index < 8; index++) {
        const item = await newVersion(course.id);
        await http().put(versionPath(item.id) + '/draft').set('Authorization', editor)
          .send({ revision: 1, title: '验收课程 ' + index, content: '验收正文', summary: '', estimatedMinutes: 1, fileIds: [] }).expect(200);
        await publish(item.id).send({ revision: 2 }).expect(200);
        courseVersionIds.push(item.id);
      }
      const root = '/api/v1/training-plans';
      const plan = (await authPost(root).send({ name: 'M3 千人发布验收', mode: 'QUICK' }).expect(201)).body.data;
      const url = root + '/' + plan.id;
      const selection = { mode: 'EXPLICIT', ids };
      await http().put(url + '/draft').set('Authorization', editor).send({ revision: 1, name: plan.name,
        startAt: '2020-01-01T00:00:00Z', dueAt: new Date(Date.now() + 900_000).toISOString(), selection, courseVersionIds }).expect(200);
      const preview = (await authPost('/api/v1/employees/selection-preview').send({ planId: plan.id, revision: 2, selection }).expect(200)).body.data;
      const key = randomUUID();
      const send = () => authPost(url + '/direct-publish').set('Idempotency-Key', key).send({ revision: 2, previewId: preview.previewId });
      const queue = new Queue(queueName, { prefix: schema, connection: publishConnection(redisTestUrl!) });
      const worker = app!.get(PublishQueue);
      const env = { ...process.env, ELTD_MYSQL_HOST: mysqlConfig.host, ELTD_MYSQL_PORT: String(mysqlConfig.port),
        ELTD_MYSQL_USER: mysqlConfig.user, ELTD_MYSQL_PASSWORD: mysqlConfig.password, ELTD_MYSQL_DATABASE: schema,
        ELTD_REDIS_URL: redisTestUrl, ELTD_PUBLISH_WORKER_ENABLED: 'true', ELTD_JOB_OPS_ENABLED: 'true', ELTD_JOB_OPS_ACTOR_ID: seed.id };
      const node = (args: string[]) => new Promise<{ code: number | string | undefined; output: string; stderr: string }>((resolve) => {
        execFile(process.execPath, ['--no-maglev', ...args], { env, timeout: 20000 }, (error, stdout, stderr) => {
          resolve({ code: error ? error.code ?? undefined : 0, output: stdout.trim(), stderr: stderr.trim() });
        });
      });
      const ops = async (...args: string[]) => {
        const result = await node(['dist/eltd-job-ops.js', ...args]);
        const json = result.code === 0 ? result.output : result.stderr;
        expect(json).toMatch(/^\{/);
        return { code: result.code, result: JSON.parse(json) };
      };
      const rows = () => db!.query(`SELECT m.employee_id AS employeeId,i.id AS instanceId,t.id AS taskId,k.course_version_id AS courseVersionId
        FROM plan_members m JOIN learning_instances i ON i.plan_member_id=m.id JOIN learning_tasks t ON t.instance_id=i.id
        JOIN template_tasks k ON k.id=t.template_task_id WHERE m.plan_id=? ORDER BY m.employee_id,k.course_version_id`, [plan.id]);
      await worker.onModuleDestroy();
      let resumed = false;
      try {
        const start = performance.now();
        const { jobId } = (await send().expect(202)).body.data;
        const acceptMs = Math.round(performance.now() - start);
        await send().expect(200).expect(({ body }) => expect(body.data.jobId).toBe(jobId));
        // 其他作业可正常执行，仅目标作业首个批次提交后触发进程退出。
        const stopped = await node(['-e', `
          require('reflect-metadata');
          const { createEltdDataSource } = require('./dist/database/config');
          const { EltdDatabaseService } = require('./dist/database/eltd-database.service');
          const { PublishQueue } = require('./dist/training/publish-queue');
          const worker = new PublishQueue(new EltdDatabaseService(createEltdDataSource()));
          const original = worker.withJob.bind(worker);
          const targetJobId = process.argv[1];
          worker.withJob = async (ref, operation) => {
            const more = await original(ref, operation);
            if (more && ref.id === targetJobId && ref.attempt === 1) process.exit(77);
            return more;
          };
          worker.onModuleInit();
          setTimeout(() => process.exit(78), 15000);
        `, jobId]);
        expect({ code: stopped.code, stderr: stopped.stderr }).toMatchObject({ code: 77 });
        expect(await ops('inspect', '--job-id', jobId)).toMatchObject({
          code: 0, result: { attempt: 1, status: 'RUNNING', successCount: 10, dispatchState: 'active' },
        });
        const checkpoint = await rows();
        expect(checkpoint).toHaveLength(80);
        const [owner] = await db!.query('SELECT e.employee_no AS employeeNo FROM employees e WHERE e.id=?',
          [checkpoint[0].employeeId]);
        const checkpointUser = 'Bearer ' + (await app!.get(EltdAuthService).login(owner.employeeNo, password)).accessToken;
        await authGet('/api/v1/me/training-plans/' + plan.id, learnerToken).expect(404);
        await authGet('/api/v1/me/learning-tasks/' + checkpoint[0].taskId, checkpointUser).expect(404);
        const recover = ['recover', '--job-id', jobId, '--expected-attempt', '1', '--action', 'requeue', '--reason', 'M3 隔离环境中断验收'];
        await ops('pause');
        expect(await ops(...recover, '--apply')).toMatchObject({ code: 2, result: { reason: 'DISPATCH_STILL_RECOVERABLE' } });
        // Worker 已退出且队列已暂停。只移除目标派发和它遗留的锁，模拟该条 Redis 记录丢失。
        const stoppedDispatchId = dispatchId({ id: jobId, planId: plan.id, attempt: 1 });
        const redis = await queue.client;
        await redis.del(queue.toKey(stoppedDispatchId + ':lock'));
        expect(await queue.remove(stoppedDispatchId, { removeChildren: false })).toBe(1);
        expect(await queue.getJobState(stoppedDispatchId)).toBe('unknown');
        expect(await queue.isPaused()).toBe(true);
        expect(await ops(...recover)).toMatchObject({ code: 0, result: { dispatchState: 'unknown', applied: false } });
        const recovery = await ops(...recover, '--apply');
        expect(recovery).toMatchObject({ code: 0, result: { beforeAttempt: 1, afterAttempt: 2, applied: true } });
        expect(await ops(...recover, '--apply')).toMatchObject({ code: 2, result: { reason: 'JOB_STATE_CHANGED' } });
        expect(await db!.query('SELECT action FROM audit_logs WHERE id=?', [recovery.result.auditId]))
          .toEqual([{ action: 'JOB_RECOVERY_REQUEUE' }]);
        await worker['run']({ data: { id: jobId, planId: plan.id, attempt: 1 } } as never);
        expect(await rows()).toEqual(checkpoint);
        const resumeAt = performance.now();
        await ops('resume');
        worker.onModuleInit();
        resumed = true;
        const until = Date.now() + 50_000;
        let status: { status: string; successCount: number; attempt: number } | undefined;
        while (Date.now() < until) {
          const { body } = await authGet('/api/v1/jobs/' + jobId).expect(200);
          status = body.data;
          if (status?.status === 'SUCCEEDED' || status?.status === 'FAILED') break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const recoveredMs = Math.round(performance.now() - resumeAt);
        expect(status).toMatchObject({ status: 'SUCCEEDED', successCount: 1000, attempt: 2 });
        expect((await authGet(url).expect(200)).body.data.status).toBe('ACTIVE');
        await authGet('/api/v1/me/training-plans/' + plan.id, learnerToken).expect(200);
        await authGet('/api/v1/me/learning-tasks/' + checkpoint[0].taskId, checkpointUser).expect(200);
        const actual = await rows();
        expect(actual).toHaveLength(8000);
        const expected = courseVersionIds.slice().sort();
        for (let index = 0; index < ids.length; index++) {
          const tasks: { employeeId: string; instanceId: string; courseVersionId: string }[] = actual.slice(index * 8, index * 8 + 8);
          expect(tasks.map(({ employeeId }) => employeeId)).toEqual(Array(8).fill(ids[index]));
          expect(tasks.map(({ courseVersionId }) => courseVersionId)).toEqual(expected);
          expect(new Set(tasks.map(({ instanceId }) => instanceId)).size).toBe(1);
        }
        const checkpointIds = new Set(checkpoint.map((task: { taskId: string }) => task.taskId));
        expect(actual.filter((task: { taskId: string }) => checkpointIds.has(task.taskId))).toEqual(checkpoint);
        expect(new Set(actual.map((task: { taskId: string }) => task.taskId)).size).toBe(8000);
        const [{ total }] = await db!.query("SELECT COUNT(*) AS total FROM job_items WHERE job_id=? AND status='SUCCEEDED'", [jobId]);
        expect(Number(total)).toBe(1000);
        console.log('M3_ACCEPTANCE', JSON.stringify({ jobId, auditId: recovery.result.auditId, acceptMs, recoveredMs,
          checkpointMembers: 10, checkpointTasks: 80, members: 1000, tasks: 8000, attempt: 2 }));

        const timings: { round: number; mode: string; responseMs: number; completionMs: number; ordinaryMs: number[] }[] = [];
        for (let round = 1; round <= 3; round++) {
          for (const mode of round === 2 ? ['async', 'sync'] : ['sync', 'async']) {
            const sample = (await authPost(root).send({ name: 'P03 ' + round + ' ' + mode, mode: 'QUICK' }).expect(201)).body.data;
            const sampleUrl = root + '/' + sample.id;
            await http().put(sampleUrl + '/draft').set('Authorization', editor).send({ revision: 1, name: sample.name,
              startAt: '2020-01-01T00:00:00Z', dueAt: new Date(Date.now() + 900_000).toISOString(),
              selection, courseVersionIds }).expect(200);
            const samplePreview = (await authPost('/api/v1/employees/selection-preview')
              .send({ planId: sample.id, revision: 2, selection }).expect(200)).body.data;
            if (mode === 'sync') {
              await worker.onModuleDestroy();
              resumed = false;
            } else if (!resumed) {
              worker.onModuleInit();
              resumed = true;
            }
            let complete = false;
            const ordinaryMs: number[] = [];
            const ordinary = (async () => {
              while (!complete) {
                const started = performance.now();
                await authGet('/api/v1/employees', rosterReader).query({ deptId: plannerDepartment, pageSize: 20 }).expect(200);
                ordinaryMs.push(Math.round(performance.now() - started));
                await new Promise((resolve) => setTimeout(resolve, 40));
              }
            })().catch((error: unknown) => ({ error }));
            const started = performance.now();
            try {
              const { body } = await authPost(sampleUrl + '/direct-publish').set('Idempotency-Key', randomUUID())
                .send({ revision: 2, previewId: samplePreview.previewId }).expect(202);
              let responseMs = Math.round(performance.now() - started);
              // 同步基线在隔离用例里内联执行相同批处理，受理计时包括批处理完成。
              if (mode === 'sync') {
                await worker['run']({ data: { id: body.data.jobId, planId: sample.id, attempt: 1 } } as never);
                responseMs = Math.round(performance.now() - started);
              }
              const deadline = Date.now() + 35_000;
              let finished: { status: string; successCount: number } | undefined;
              while (Date.now() < deadline) {
                const reply = await authGet('/api/v1/jobs/' + body.data.jobId).expect(200);
                finished = reply.body.data;
                if (finished?.status === 'SUCCEEDED' || finished?.status === 'FAILED') break;
                await new Promise((resolve) => setTimeout(resolve, 100));
              }
              const completionMs = mode === 'sync' ? responseMs : Math.round(performance.now() - started);
              expect(finished).toMatchObject({ status: 'SUCCEEDED', successCount: 1000 });
              const [{ invalid }]: { invalid: string }[] = await db!.query(`SELECT COUNT(*) AS invalid FROM plan_members m
                LEFT JOIN learning_instances i ON i.plan_member_id=m.id WHERE m.plan_id=? AND (i.id IS NULL OR
                (SELECT COUNT(DISTINCT k.course_version_id) FROM learning_tasks t JOIN template_tasks k ON k.id=t.template_task_id
                 WHERE t.instance_id=i.id AND k.course_version_id IN (?))<>8)`, [sample.id, courseVersionIds]);
              expect(Number(invalid)).toBe(0);
              timings.push({ round, mode, responseMs, completionMs, ordinaryMs });
            } finally {
              complete = true;
              const probeFailure = await ordinary;
              if (probeFailure) throw probeFailure.error;
            }
          }
        }
        console.log('M3_P03', JSON.stringify(timings.map(({ ordinaryMs, ...sample }) => {
          const sorted = ordinaryMs.sort((a, b) => a - b);
          return { ...sample, ordinarySamples: sorted.length, ordinaryP95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] };
        })));
      } finally {
        await queue.resume();
        await queue.close();
        if (!resumed) worker.onModuleInit();
      }
    }, 240_000);

  (process.env.ELTD_M3_ACCEPTANCE === 'true' ? it : it.skip)('M3 measures P01 with 100000 employees and verifies scoped results', async () => {
    const outside = randomUUID(), position = randomUUID();
    await db!.query("INSERT INTO departments (id,name) VALUES (?,'P01 范围外部门')", [outside]);
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'P01','P01 测试岗位')", [position]);
    for (let offset = 0; offset < 100000; offset += 1000) {
      const employees = Array.from({ length: 1000 }, (_, i) => {
        const ordinal = offset + i;
        return [randomUUID(), 'P01-' + String(ordinal).padStart(6, '0'), 'P01 员工', ordinal % 100 === 0 ? plannerDepartment : outside, position];
      });
      await db!.query('INSERT INTO employees (id,employee_no,display_name,dept_id,position_id) VALUES ?', [employees]);
    }
    const where = "WHERE dept_id=? AND status='ACTIVE' AND (LOCATE(?,employee_no)>0 OR LOCATE(?,display_name)>0)";
    const args = [plannerDepartment, 'P01-', 'P01-'];
    const indexed = 'FROM employees ' + where;
    const baseline = 'FROM employees IGNORE INDEX (ix_employees_dept) ' + where;
    const read = async (from: string) => {
      const [summary] = await db!.query('SELECT COUNT(*) AS total ' + from, args);
      const list = await db!.query('SELECT id,employee_no AS employeeNo ' + from + ' ORDER BY employee_no,id LIMIT 20', args);
      return { total: Number(summary.total), list };
    };
    const expected = await read(indexed);
    expect(expected.total).toBe(1000);
    expect(await read(baseline)).toEqual(expected);
    const plans = await Promise.all([baseline, indexed].map(async (from) => {
      const [explain] = await db!.query('EXPLAIN SELECT COUNT(*) ' + from, args);
      return { key: explain.key, rows: Number(explain.rows) };
    }));
    expect(plans[1].key).toBe('ix_employees_dept');
    const result: Record<'baseline' | 'indexed' | 'api', number[]> = { baseline: [], indexed: [], api: [] };
    const request = () => authGet('/api/v1/employees', rosterReader)
      .query({ deptId: plannerDepartment, status: 'ACTIVE', keyword: 'P01-', pageSize: 20 }).expect(200);
    await request();
    for (let round = 0; round < 24; round++) {
      const order: ('baseline' | 'indexed')[] = round % 2 ? ['indexed', 'baseline'] : ['baseline', 'indexed'];
      for (const mode of order) {
        const start = performance.now();
        expect(await read(mode === 'indexed' ? indexed : baseline)).toEqual(expected);
        result[mode].push(performance.now() - start);
      }
      const start = performance.now();
      const { body } = await request();
      result.api.push(performance.now() - start);
      expect(body.data.total).toBe(expected.total);
      expect(body.data.items.map(({ id }: { id: string }) => id)).toEqual(expected.list.map(({ id }: { id: string }) => id));
    }
    const p95 = (samples: number[]) => Number(samples.slice().sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1].toFixed(2));
    const [{ version }] = await db!.query('SELECT VERSION() AS version');
    console.log('M3_P01', JSON.stringify({ mysql: version, seeded: 100000, scopeCount: expected.total, rounds: 24, plans,
      p95Ms: { ignoreDepartmentIndex: p95(result.baseline), indexed: p95(result.indexed), scopedApi: p95(result.api) } }));
  }, 120_000);

  (process.env.ELTD_M3_ACCEPTANCE === 'true' ? it : it.skip)('M3 measures P07 plan locks on real learning completion', async () => {
    const position = randomUUID();
    const [seed] = await db!.query("SELECT password_hash AS hash FROM users WHERE username='category-reader'");
    const people = Array.from({ length: 100 }, (_, index) => ({ id: randomUUID(), user: randomUUID(), name: 'P07-' + index }));
    await db!.query("INSERT INTO positions (id,code,name) VALUES (?,'P07','P07 测试岗位')", [position]);
    await db!.query('INSERT INTO users (id,username,display_name,password_hash) VALUES ?',
      [people.map(({ user, name }) => [user, name, name, seed.hash])]);
    await db!.query('INSERT INTO employees (id,employee_no,display_name,user_id,dept_id,position_id) VALUES ?',
      [people.map(({ id, user, name }) => [id, name, name, user, plannerDepartment, position])]);
    const { course } = await courseFixture('P07 学习并发');
    const resource = await newVersion(course.id);
    await http().put(versionPath(resource.id) + '/draft').set('Authorization', editor)
      .send({ revision: 1, title: 'P07 单任务', content: 'P07 验收正文', summary: '', estimatedMinutes: 1, fileIds: [] }).expect(200);
    await publish(resource.id).send({ revision: 2 }).expect(200);
    const worker = app!.get(PublishQueue);
    const learning = app!.get(LearningService);
    await worker.onModuleDestroy();
    type Sample = { requestMs: number; planLock: 'SHARE' | 'UPDATE'; planLockRoundTripMs: number };
    const p = (samples: number[], percentile: number) =>
      Number(samples.slice().sort((a, b) => a - b)[Math.ceil(samples.length * percentile) - 1].toFixed(2));
    const outcomes: unknown[] = [];
    try {
      for (const count of [10, 50, 100]) {
        for (const share of count === 50 ? [true, false] : [false, true]) {
          const expectedLock = share ? 'SHARE' : 'UPDATE';
          const selection = { mode: 'EXPLICIT', ids: people.slice(0, count).map(({ id }) => id) };
          const root = '/api/v1/training-plans';
          const plan = (await authPost(root).send({ name: 'P07 ' + count, mode: 'QUICK' }).expect(201)).body.data;
          const url = root + '/' + plan.id;
          await http().put(url + '/draft').set('Authorization', editor).send({ revision: 1, name: plan.name,
            startAt: '2020-01-01T00:00:00Z', dueAt: new Date(Date.now() + 900_000).toISOString(),
            selection, courseVersionIds: [resource.id] }).expect(200);
          const preview = (await authPost('/api/v1/employees/selection-preview').send({ planId: plan.id, revision: 2, selection }).expect(200)).body.data;
          const { jobId } = (await authPost(url + '/direct-publish').set('Idempotency-Key', randomUUID())
            .send({ revision: 2, previewId: preview.previewId }).expect(202)).body.data;
          await worker['run']({ data: { id: jobId, planId: plan.id, attempt: 1 } } as never);
          const tasks: { id: string; userId: string }[] = await db!.query(`SELECT t.id,e.user_id AS userId FROM learning_tasks t
            JOIN learning_instances i ON i.id=t.instance_id JOIN plan_members m ON m.id=i.plan_member_id
            JOIN employees e ON e.id=m.employee_id WHERE m.plan_id=? ORDER BY e.employee_no`, [plan.id]);
          expect(tasks).toHaveLength(count);
          await db!.query("UPDATE learning_tasks SET status='IN_PROGRESS' WHERE id IN (?)", [tasks.map(({ id }) => id)]);
          const clock = performance.now();
          // 两组都在服务事务层运行，排除 HTTP 鉴权开销和外层组织全局写锁，只改变计划行锁。
          const sampled = await Promise.allSettled(tasks.map(async ({ id, userId }): Promise<Sample> => {
            const start = performance.now();
            const observed = await db!.transaction('READ COMMITTED', async (tx) => {
              let trace: Omit<Sample, 'requestMs'> | undefined;
              const original = tx.query.bind(tx);
              tx.query = async (sql, params) => {
                const lockPattern = /^SELECT\s+id\s+FROM\s+training_plans\s+WHERE\s+id\s*=\s*\?\s+FOR\s+UPDATE\s*$/i;
                if (!lockPattern.test(sql)) return original(sql, params);
                if (trace || params?.length !== 1 || params[0] !== plan.id) throw new Error('P07 命中了非预期的计划行锁');
                const lockSql = share ? sql.replace(/FOR\s+UPDATE\s*$/i, 'FOR SHARE') : sql;
                const planLock = /FOR\s+(UPDATE|SHARE)\s*$/i.exec(lockSql)?.[1].toUpperCase();
                if (planLock !== expectedLock) throw new Error('P07 实际 SQL 与选定的锁类型不一致');
                const before = performance.now();
                const result = await original(lockSql, params);
                trace = { planLock: expectedLock, planLockRoundTripMs: performance.now() - before };
                return result;
              };
              await learning.complete(new OrganizationAccess(tx, userId), id, { revision: 1 }, randomUUID(), randomUUID());
              if (!trace) throw new Error('P07 未捕获计划行锁，不能比较两种锁策略');
              return trace;
            });
            return { requestMs: performance.now() - start, ...observed };
          }));
          const wallMs = performance.now() - clock;
          const failed = sampled.flatMap((entry) => entry.status === 'rejected' ? [String(entry.reason)] : []);
          expect(failed).toEqual([]);
          const successful = sampled.flatMap((entry) => entry.status === 'fulfilled' ? [entry.value] : []);
          expect(successful.map(({ planLock }) => planLock)).toEqual(Array(count).fill(expectedLock));
          const [counts] = await db!.query(`SELECT COUNT(*) AS instances, SUM(i.completed_count=1) AS completed,
            COUNT(r.id) AS results, SUM(r.outcome='GRADUATED') AS graduated FROM learning_instances i
            JOIN plan_members m ON m.id=i.plan_member_id LEFT JOIN training_results r ON r.instance_id=i.id WHERE m.plan_id=?`, [plan.id]);
          expect(Object.values(counts).map(Number)).toEqual([count, count, count, count]);
          outcomes.push({ concurrency: count, lock: expectedLock, failures: failed.length,
            perSecond: Number((count * 1000 / wallMs).toFixed(1)), p95Ms: p(successful.map((row) => row.requestMs), 0.95),
            p99Ms: p(successful.map((row) => row.requestMs), 0.99), lockQueryP95Ms: p(successful.map((row) => row.planLockRoundTripMs), 0.95) });
        }
      }
      console.log('M3_P07', JSON.stringify(outcomes));
    } finally {
      worker.onModuleInit();
    }
  }, 150_000);

  (redisTestUrl && process.env.ELTD_M3_ACCEPTANCE === 'true' ? it : it.skip)(
    'T10 reconciles a 5000-row employee import and rejects a workbook over capacity', async () => {
      const department = randomUUID(), position = randomUUID();
      await db!.query('INSERT INTO departments (id,name) VALUES (?,?)', [department, 'T10 导入部门']);
      await db!.query('INSERT INTO positions (id,code,name) VALUES (?,?,?)', [position, 'T10-IMPORT', 'T10 导入岗位']);
      const book = new Workbook();
      const sheet = book.addWorksheet(importSheet);
      sheet.addRow(importHeader);
      for (let i = 1; i <= 4998; i++) sheet.addRow(['T10-' + i, '模拟员工 ' + i, department, position]);
      sheet.addRow(['T10-1', '重复员工', department, position]);
      sheet.addRow(['T10-INVALID', '无效岗位', department, 'not-a-uuid']);
      const endpoint = '/api/v1/jobs/employee-import';
      const upload = (bytes: Buffer) => authPost('/api/v1/files', employeeImporter).field('purpose', 'EMPLOYEE_IMPORT')
        .attach('file', bytes, { filename: 't10.xlsx', contentType: workbookMime });
      const fileId = (await upload(Buffer.from(await book.xlsx.writeBuffer())).expect(201)).body.data.id;
      sheet.addRow(['T10-EXTRA', '额外员工', department, position]);
      await upload(Buffer.from(await book.xlsx.writeBuffer())).expect(422)
        .expect(({ body }) => expect(body.data.reason).toBe('IMPORT_INVALID_WORKBOOK'));

      const { jobId } = (await authPost(endpoint, employeeImporter).set('Idempotency-Key', randomUUID())
        .send({ fileId }).expect(202)).body.data;
      let job: { status: string; errorFileId: string } | undefined;
      const until = Date.now() + 90_000;
      while (Date.now() < until) {
        job = (await authGet(endpoint + '/' + jobId, employeeImporter).expect(200)).body.data;
        if (job && ['SUCCEEDED', 'PARTIAL_SUCCESS', 'FAILED'].includes(job.status)) break;
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      expect(job).toMatchObject({ status: 'PARTIAL_SUCCESS', expectedCount: 5000, successCount: 4998, failedCount: 2 });
      const [{ employees }] = await db!.query('SELECT COUNT(*) AS employees FROM employees WHERE dept_id=?', [department]);
      expect(Number(employees)).toBe(4998);
      const [{ total, uniqueRows }] = await db!.query('SELECT COUNT(*) AS total,COUNT(DISTINCT item_key) AS uniqueRows FROM job_items WHERE job_id=?', [jobId]);
      expect([Number(total), Number(uniqueRows)]).toEqual([5000, 5000]);
      const reportPath = '/api/v1/files/' + job?.errorFileId + '/download';
      await authGet(reportPath, otherImporter).expect(404);
      const { body } = await authGet(reportPath, employeeImporter).expect(200);
      const report = new Workbook();
      await report.xlsx.read(Readable.from([body]));
      const rows = report.getWorksheet('失败明细');
      expect([rows?.getRow(2).getCell(1).text, rows?.getRow(3).getCell(1).text]).toEqual(['5000', '5001']);
      expect([rows?.getRow(2).getCell(6).value, rows?.getRow(3).getCell(6).value])
        .toEqual(['工号已存在', '工号、姓名、部门或岗位格式不正确']);
    }, 120_000);
});
