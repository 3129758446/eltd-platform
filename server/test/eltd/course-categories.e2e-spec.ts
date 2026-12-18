import '../../src/config/load-env';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import mysql from 'mysql2/promise';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ELTD_AUTH_CONFIG } from '../../src/eltd/auth/auth.config';
import { hashPassword } from '../../src/eltd/auth/password';
import { createEltdDataSource } from '../../src/eltd/database/config';
import { CreateEltdCourseCategories1797503000000 } from '../../src/eltd/database/migrations/1797503000000-create-eltd-course-categories';
import { CreateEltdCourses1797504000000 } from '../../src/eltd/database/migrations/1797504000000-create-eltd-courses';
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
  let fileDirectory: string;
  const previousFileDirectory = process.env.ELTD_FILE_DIR;

  const http = () => request(app!.getHttpServer());
  const list = (token = editor) => http().get(path).set('Authorization', token);
  const create = (token = editor) => http().post(path).set('Authorization', token);
  const patch = (id: string, token = editor) => http().patch(`${path}/${id}`).set('Authorization', token);

  beforeAll(async () => {
    fileDirectory = await mkdtemp(join(tmpdir(), 'eltd-attachment-test-'));
    process.env.ELTD_FILE_DIR = fileDirectory;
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
    const manage = [...read, 'resource:category:manage', 'resource:course:manage', 'resource:course:publish', 'system:audit:read',
      'training:template:read', 'training:template:manage', 'training:template:publish'];
    editor = await createSession('category-editor', manage);
    reader = await createSession('category-reader', read);
    scopedEditor = await createSession('category-scoped', manage, true);
    unrelated = await createSession('existing-org-admin', ['org:manage']);
    writeOnly = await createSession('draft-write-only', ['resource:course:manage']);
    draftManager = await createSession('draft-manager', [...read, 'resource:course:manage']);
    publisherOnly = await createSession('publisher-only', [...read, 'resource:course:publish']);
    templateManager = await createSession('template-manager', ['training:template:read', 'training:template:manage']);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (db?.isInitialized) await db.destroy();
    if (owner) {
      try { await owner.query(`DROP DATABASE IF EXISTS \`${schema}\``); } finally { await owner.end(); }
    }
    if (previousFileDirectory === undefined) delete process.env.ELTD_FILE_DIR;
    else process.env.ELTD_FILE_DIR = previousFileDirectory;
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

  it('returns minimal position options to template readers without exposing the organization endpoint', async () => {
    const positionId = randomUUID();
    await db!.query("INSERT INTO positions (id, code, name, status) VALUES (?, 'template-position', '培养岗位', 'ACTIVE')", [positionId]);
    const path = '/api/v1/templates/position-options';
    await http().get(path).expect(401);
    await authGet(path, reader).expect(403);
    await authGet(path, scopedEditor).expect(403);
    await authGet('/api/v1/positions', templateManager).expect(403);
    await authGet(path, templateManager).query({ page: 1, pageSize: 100 }).expect(200).expect(({ body }) => {
      expect(body.data.items).toContainEqual({ id: positionId, name: '培养岗位', status: 'ACTIVE' });
    });
    await authPost('/api/v1/templates', templateManager)
      .send({ name: '按岗位培养', positionId, description: '' }).expect(201);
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
    await publish(added.id, publisherOnly).send({ revision: 1 }).expect(403);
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
});
