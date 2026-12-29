// 使用 Chromium 和模拟 API 验证业务页面、权限入口和关键状态变化。
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { extname, resolve, sep } = require('node:path');
const { chromium } = require(process.env.ELTD_PLAYWRIGHT_MODULE || 'playwright');

const root = resolve(__dirname, '../client/dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = resolve(root, path.startsWith('/assets/') ? '.' + path : 'index.html');
  if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(file);
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.end(bytes);
  } catch { res.writeHead(404).end(); }
});

const now = Date.parse('2030-01-01T12:00:00.000Z');
const cutoff = now + 3000;
const iso = (time) => new Date(time).toISOString();
const user = { id: 't23-user', displayName: '验收用户', employeeId: 't23-employee', roleCodes: [],
  permissionCodes: ['practice:review'], globalPermissionCodes: [] };
const pageData = (items) => ({ items, total: items.length, page: 1, pageSize: 20 });
const times = (closed) => ({ serverNow: iso(closed ? cutoff : now), nextBoundaryAt: closed ? null : iso(cutoff) });
const evidence = '验收证据应在截止后保留';
const submission = (closed) => ({
  id: 't23-evidence', taskId: 't23-practice', attemptNo: 1, content: evidence, submittedAt: iso(now - 1000),
  attachment: null, review: null, taskRevision: 4, displayStatus: closed ? 'REVIEW_EXPIRED_PENDING_ARCHIVE' : 'SUBMITTED',
  allowedCommands: closed ? [] : ['REVIEW'],
  context: { taskTitle: '边界实践', employeeName: '验收员工', instructions: '说明', acceptanceCriteria: '标准' }, ...times(closed),
});

async function expectVisible(page, locator, visible = true) {
  // 时钟暂停时显式推进 React 批处理与动画帧。
  for (let frame = 0; frame < 100; frame++) {
    if (await locator.isVisible() === visible) return;
    await page.clock.runFor(16);
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.equal(await locator.isVisible(), visible, await page.locator('body').innerText());
}

async function mockApi(page, handle, onUnexpectedWrite = () => {}, currentUser = user) {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const send = (data) => route.fulfill({ json: { code: 0, msg: 'success', data, requestId: 't23' } });
    if (path.endsWith('/auth/me')) return send(currentUser);
    if (path.endsWith('/auth/refresh')) return send({ user: currentUser, accessToken: 't23-fixture', expiresIn: 3600 });
    if (path.endsWith('/reviews/plan-options')) return send(pageData([]));
    const handled = handle(path, request, send, route);
    if (handled) return handled;
    if (request.method() === 'POST') onUnexpectedWrite();
    return route.fulfill({ status: 404, json: { code: 404, msg: 'Unexpected request', requestId: 't23' } });
  });
}

async function verify(browser, origin, pathname, endpoint, model, before, after) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  let closed = false;
  let reads = 0;
  let writes = 0;
  try {
    await page.clock.install({ time: now - 5000 });
    await page.clock.pauseAt(now);
    await mockApi(page, (path, request, send) => {
      if (path === endpoint && request.method() === 'GET') {
        reads++;
        return send(model(closed));
      }
    }, () => { writes++; });
    await page.goto(origin + pathname);
    await before(page);
    assert.equal(reads, 1);
    const untilBefore = cutoff - 200 - await page.evaluate(() => Date.now());
    assert(untilBefore > 0, '页面应在截止前完成初始化');
    await page.clock.runFor(untilBefore);
    assert.equal(reads, 1, '截止前不应发起刷新');
    closed = true;
    const refreshed = page.waitForResponse((response) =>
      new URL(response.url()).pathname === endpoint && response.request().method() === 'GET');
    await page.clock.runFor(750);
    const response = await refreshed;
    assert.equal(response.status(), 200, '截止刷新应返回 HTTP 200');
    assert.equal((await response.json()).code, 0, '截止刷新应返回业务成功');
    await after(page);
    await page.clock.runFor(500);
    assert.equal(await page.getByRole('alert').count(), 0, '刷新成功后不应显示错误提示');
    assert.equal(reads, 2, '到期后只应发起一次截止刷新');
    assert.equal(writes, 0, '跨过截止时间不会自行提交业务操作');
  } finally { await page.close(); }
}

async function verifyMentorRouteRecovery(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const path = '/admin/mentor-assignments';
  const mentorModule = /\/(?:assets\/MentorAssignmentsPage-[^/]+\.js|src\/training\/mentors\/pages\/MentorAssignmentsPage\.tsx)(?:\?.*)?$/;
  try {
    await mockApi(page, (url, _request, send) => {
      if (url === '/api/v1/training-plans/mentor-assignments') return send(pageData([]));
    }, undefined, { ...user, permissionCodes: ['training:plan:reassign-mentor'] });
    await page.route(mentorModule, (route) => route.abort(), { times: 1 });
    await page.goto(origin + path + '?planId=fixture-plan');
    await page.getByText('页面加载失败', { exact: true }).waitFor();
    assert.equal(await page.getByText('Unexpected Application Error!').count(), 0);
    await page.getByRole('button', { name: '重新加载' }).click();
    await page.getByRole('heading', { name: '成员导师替换' }).waitFor();
    const back = page.getByRole('link', { name: '返回全部计划' });
    await back.locator('.anticon-arrow-left').waitFor();
    await back.click();
    await page.waitForURL(origin + path);
    await back.waitFor({ state: 'detached' });
  } finally { await page.close(); }
}

// 候选列表变化和修订冲突都必须阻止再次发送替换命令。
async function verifyMentorReplacementConflict(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const member = { id: 'fixture-member', planId: 'fixture-plan', planName: '验收计划', employeeName: '验收员工',
    deptName: '验收部门', mentorName: '当前导师', reviewUntil: iso(cutoff), revision: 4 };
  const memberPath = `/api/v1/training-plans/${member.planId}/members/${member.id}`;
  const commands = [];
  const replacement = { id: 'fixture-mentor', displayName: '候选甲' };
  try {
    await mockApi(page, (path, request, send, route) => {
      if (path.endsWith('/mentor-assignments')) return send(pageData([member]));
      if (path === memberPath + '/mentor-options') {
        const keyword = new URL(request.url()).searchParams.get('keyword');
        return send(pageData(keyword ? [] : [replacement]));
      }
      if (path === memberPath + '/reassign-mentor' && request.method() === 'POST') {
        commands.push(request.postDataJSON());
        return route.fulfill({ status: 409, json: { code: 409, msg: '验收修订冲突', requestId: 't23' } });
      }
    }, undefined, { ...user, permissionCodes: ['training:plan:reassign-mentor'] });
    await page.goto(origin + '/admin/mentor-assignments?planId=' + member.planId);
    await page.getByRole('button', { name: '替换导师' }).click();
    const dialog = page.getByRole('dialog');
    const search = dialog.getByPlaceholder('搜索候选导师');
    const candidate = dialog.getByRole('row', { name: /候选甲/ });
    const confirm = dialog.getByRole('button', { name: '确认替换' });
    const reason = '原导师已交接';
    await candidate.getByRole('radio').check();
    await dialog.getByRole('textbox', { name: '替换原因' }).fill(reason);
    assert.equal(await confirm.isEnabled(), true);
    await search.fill('无匹配');
    await search.press('Enter');
    await candidate.waitFor({ state: 'detached' });
    assert.equal(await confirm.isEnabled(), false);
    assert.equal(commands.length, 0);
    await search.clear();
    await search.press('Enter');
    await candidate.getByRole('radio').check();
    await confirm.click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await confirm.isEnabled(), false);
    assert.deepEqual(commands, [{ revision: member.revision, mentorUserId: replacement.id, reason }]);
  } finally { await page.close(); }
}

async function verifyTemplateHistoryNavigation(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const version = { id: 'fixture-version', templateId: 'fixture-template', name: '验收模板', versionNo: 1,
    revision: 1, status: 'PUBLISHED', positionId: null, description: '', stages: [] };
  try {
    await mockApi(page, (url, _request, send) => {
      if (url === '/api/v1/template-versions/' + version.id) return send(version);
      if (url === `/api/v1/templates/${version.templateId}/versions`) return send(pageData([version]));
      if (url === '/api/v1/templates/position-options') return send(pageData([]));
      if (url === '/api/v1/templates') return send(pageData([{ id: version.templateId, name: version.name,
        positionId: null, status: 'ACTIVE', usableForNewPlan: true, unavailableResourceVersionIds: [] }]));
    }, undefined, { ...user, permissionCodes: ['workspace:admin', 'training:template:read'] });
    await page.goto(origin + '/admin/templates/version/' + version.id);
    await page.getByRole('textbox', { name: '模板名称' }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: '模板名称' }).isDisabled(), true);
    const back = page.getByRole('link', { name: '返回版本历史' });
    await back.locator('.anticon-arrow-left').waitFor();
    await back.click();
    await page.waitForURL(origin + '/admin/templates/' + version.templateId);
    await page.getByRole('link', { name: 'v1 验收模板' }).waitFor();
    await page.getByRole('link', { name: '返回模板列表' }).click();
    await page.waitForURL(origin + '/admin/templates');
    await page.getByRole('link', { name: version.name }).waitFor();
    assert.equal(await page.getByRole('button', { name: '新建模板' }).count(), 0);
  } finally { await page.close(); }
}

async function verifyTemplateEditorMigration(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  page.setDefaultTimeout(12000);
  const templates = '/api/v1/templates';
  const versions = '/api/v1/template-versions';
  // 首两个阶段用于拖拽，第三个阶段补足验收要求的八项任务。
  const makeStage = (id, title, sortOrder, taskCount = 1) => ({ id, title, sortOrder, suggestedDays: 1,
    tasks: Array.from({ length: taskCount }, (_, index) => ({ id: `task-${id}-${index + 1}`, sortOrder: index + 1,
      title: `${title}任务 ${index + 1}`, type: 'PRACTICE', instructions: '提交说明', acceptanceCriteria: '完成验收' })) });
  const original = { id: 'migration-source', templateId: 'migration-template', versionNo: 1, revision: 1, status: 'PUBLISHED',
    name: '模板迁移验收', positionId: null, description: '',
    stages: [makeStage('migration-stage-a', '第一阶段', 1), makeStage('migration-stage-b', '第二阶段', 2),
      makeStage('migration-stage-c', '第三阶段', 3, 6)] };
  let draft = { ...original, id: 'migration-draft', versionNo: 2, status: 'DRAFT' };
  const writes = [];
  const readOrder = () => page.getByRole('textbox', { name: '阶段标题' }).evaluateAll((nodes) => nodes.map(({ value }) => value));
  try {
    await mockApi(page, (url, request, send) => {
      if (url === templates + '/position-options') return send(pageData([]));
      if (url === templates + '/' + original.templateId + '/versions') {
        assert.deepEqual(request.postDataJSON(), { sourceVersionId: original.id });
        return send({ templateId: draft.templateId, versionId: draft.id, revision: draft.revision });
      }
      if (url === versions + '/' + original.id) return send(original);
      if (url === versions + '/' + draft.id) return send(draft);
      if (url === versions + '/' + draft.id + '/draft') {
        const data = request.postDataJSON();
        assert.equal(data.revision, draft.revision);
        writes.push('save');
        draft = { ...draft, ...data, revision: draft.revision + 1 };
        return send(draft);
      }
      if (url === versions + '/' + draft.id + '/publish') {
        assert.deepEqual(request.postDataJSON(), { revision: draft.revision });
        writes.push('publish');
        draft = { ...draft, status: 'PUBLISHED', revision: draft.revision + 1 };
        return send(draft);
      }
    }, undefined, { ...user, permissionCodes: ['workspace:admin', 'resource:read', 'training:template:read', 'training:template:manage', 'training:template:publish'],
      globalPermissionCodes: ['training:template:manage', 'training:template:publish'] });
    await page.goto(origin + '/admin/templates/version/' + original.id);
    await page.getByRole('button', { name: '复制为新草稿' }).click();
    await page.waitForURL(origin + '/admin/templates/version/' + draft.id);
    await page.getByRole('button', { name: '拖动阶段 1' }).press('ArrowDown');
    assert.deepEqual(await readOrder(), ['第二阶段', '第一阶段', '第三阶段']);
    await page.getByRole('button', { name: /^撤\s*销$/ }).click();
    assert.deepEqual(await readOrder(), ['第一阶段', '第二阶段', '第三阶段']);
    await page.getByRole('button', { name: /^重\s*做$/ }).click();
    assert.deepEqual(await readOrder(), ['第二阶段', '第一阶段', '第三阶段']);
    await page.getByText('草稿已保存', { exact: true }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: '拖动阶段 1' }).waitFor();
    assert.deepEqual(await readOrder(), ['第二阶段', '第一阶段', '第三阶段']);
    const source = await page.getByRole('button', { name: '拖动阶段 1' }).boundingBox();
    const target = await page.getByRole('button', { name: '拖动阶段 2' }).boundingBox();
    assert.ok(source && target);
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 15 });
    await page.mouse.up();
    await page.getByText('草稿已保存', { exact: true }).waitFor();
    assert.deepEqual(await readOrder(), ['第一阶段', '第二阶段', '第三阶段']);
    // 发布须等待当前编辑保存，并以最新服务端修订执行。
    await page.getByRole('textbox', { name: '模板名称' }).fill('模板迁移发布');
    await page.getByRole('button', { name: '发布模板', exact: true }).click();
    await page.getByText('保存当前修改并发布模板？').waitFor();
    await page.getByRole('button', { name: /^确\s*定$/ }).click();
    await page.getByRole('heading', { name: '模板迁移发布 · v2 · 已发布' }).waitFor();
    assert.deepEqual(writes.slice(-2), ['save', 'publish']);
    assert.equal(await page.getByRole('textbox', { name: '模板名称' }).isDisabled(), true);
    assert.deepEqual(draft.stages.map(({ id, sortOrder, tasks }) => [id, sortOrder, tasks.map((task) => task.id)]),
      original.stages.map(({ id, sortOrder, tasks }) => [id, sortOrder, tasks.map((task) => task.id)]));
  } finally { await page.close(); }
}

// 两个独立工作台打开同一修订，第二个窗口收到冲突后只能基于最新修订保存。
async function verifyTemplateConflictBetweenWindows(browser, origin) {
  const first = await browser.newPage();
  const second = await browser.newPage();
  const versionId = 'closure-template-version';
  const nameInput = (page) => page.getByRole('textbox', { name: '模板名称' });
  const save = (page) => page.getByRole('button', { name: '保存草稿' });
  const editor = { ...user, permissionCodes: ['workspace:admin', 'resource:read', 'training:template:read', 'training:template:manage'],
    globalPermissionCodes: ['training:template:manage'] };
  const writes = [];
  let draft = { id: versionId, templateId: 'closure-template', versionNo: 1, revision: 1, status: 'DRAFT',
    name: '并行编辑验收', positionId: null, description: '', stages: [] };
  try {
    for (const page of [first, second]) {
      page.setDefaultTimeout(12000);
      await mockApi(page, (path, request, send, route) => {
        const base = '/api/v1/template-versions/' + versionId;
        if (path === '/api/v1/templates/position-options') return send(pageData([]));
        if (path === base) return send(draft);
        if (path === base + '/draft') {
          const data = request.postDataJSON();
          writes.push([data.revision, data.name]);
          if (data.revision !== draft.revision) return route.fulfill({ status: 409,
            json: { code: 409, msg: '模板已更新', data: { reason: 'REVISION_CONFLICT' }, requestId: 'closure' } });
          draft = { ...draft, ...data, revision: draft.revision + 1 };
          return send(draft);
        }
      }, undefined, editor);
    }
    await Promise.all([first, second].map(async (page) => {
      await page.goto(origin + '/admin/templates/version/' + versionId);
      await page.getByText('版本号 1').waitFor();
    }));
    await nameInput(first).fill('第一个窗口保存');
    await save(first).click();
    await first.getByText('版本号 2').waitFor();
    await nameInput(second).fill('第二个窗口未保存');
    await save(second).click();
    await second.getByText('版本冲突，自动保存已暂停').waitFor();
    assert.equal(await nameInput(second).inputValue(), '第二个窗口未保存');
    assert.equal(await save(second).isDisabled(), true);
    await second.getByRole('button', { name: '加载最新版本' }).click();
    await second.getByRole('button', { name: /^确\s*定$/ }).click();
    await second.getByText('版本号 2').waitFor();
    assert.equal(await nameInput(second).inputValue(), '第一个窗口保存');
    await nameInput(second).fill('第二个窗口再次保存');
    await save(second).click();
    await second.getByText('版本号 3').waitFor();
    assert.deepEqual(writes, [[1, '第一个窗口保存'], [1, '第二个窗口未保存'], [2, '第二个窗口再次保存']]);
  } finally { await Promise.all([first.close(), second.close()]); }
}

async function verifyEmployeeProfileNavigation(browser, origin) {
  const page = await browser.newPage();
  const list = '/admin/organization?tab=employees';
  const profile = (prefix, id) => `${prefix}/employees/${id}/training-profile`;
  try {
    const employee = { deptId: 'department', positionId: 'position', status: 'ACTIVE', roles: [] };
    await mockApi(page, (path, _request, send, route) => {
      if (path === '/api/v1/employees') return send(pageData([
        { ...employee, id: 'in-scope', employeeNo: '101', displayName: '授权范围内', canReadTrainingProfile: true },
        { ...employee, id: 'out-of-scope', employeeNo: '102', displayName: '授权范围外', canReadTrainingProfile: false },
      ]));
      if (path === '/api/v1/departments/tree') return send([{ id: 'department', name: '研发部门', status: 'ACTIVE',
        parentId: null, activeEmployeeCount: 2, children: [] }]);
      if (path === '/api/v1/positions') return send(pageData([{ id: 'position', code: 'DEV', name: '研发工程师',
        status: 'ACTIVE', activeEmployeeCount: 2 }]));
      if (path === profile('/api/v1', 'in-scope')) return send({ ...pageData([]), employeeName: '授权范围内' });
      if (path === profile('/api/v1', 'out-of-scope')) {
        return route.fulfill({ status: 403, json: { code: 403, msg: '没有数据范围权限', data: null, requestId: 't23' } });
      }
    }, undefined, { ...user, roleCodes: ['eltd:training-hr'], globalPermissionCodes: ['org:read', 'employee:read'],
      permissionCodes: ['workspace:admin', 'org:read', 'employee:read', 'training:profile:read'] });
    await page.goto(origin + list);
    const scopedRow = page.getByRole('row', { name: /授权范围内/ });
    const otherRow = page.getByRole('row', { name: /授权范围外/ });
    await otherRow.waitFor();
    assert.equal(await otherRow.getByRole('link', { name: '培训档案' }).count(), 0);
    // HR 可读组织目录，但前端不会展示角色维护、审计或组织写入入口。
    assert.equal(await page.getByRole('tab', { name: '角色', exact: true }).count(), 0);
    assert.equal(await page.getByRole('tab', { name: '审计记录', exact: true }).count(), 0);
    await page.getByRole('tab', { name: '部门', exact: true }).click();
    await page.getByRole('row', { name: /研发部门/ }).getByRole('cell', { name: '2', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '新增部门' }).isVisible(), false);
    await page.getByRole('tab', { name: '岗位', exact: true }).click();
    await page.getByRole('row', { name: /研发工程师/ }).getByRole('cell', { name: '2', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '新增岗位' }).isVisible(), false);
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'positions');
    await page.goBack();
    await page.getByRole('tab', { name: '部门', exact: true, selected: true }).waitFor();
    await page.goForward();
    await page.getByRole('tab', { name: '岗位', exact: true, selected: true }).waitFor();
    await page.getByRole('tab', { name: '员工', exact: true }).click();
    await scopedRow.getByRole('link', { name: '培训档案' }).click();
    await page.getByRole('heading', { name: '授权范围内 · 培训档案' }).waitFor();
    const back = page.getByRole('link', { name: '返回员工列表' });
    assert.equal(await back.getAttribute('href'), list);
    await back.locator('.anticon-arrow-left').waitFor();
    await back.click();
    await page.waitForURL(origin + list);
    await page.goto(origin + profile('/admin/organization', 'out-of-scope'));
    await page.waitForURL(origin + list);
    await otherRow.waitFor();
    assert.equal(await page.getByText('没有数据范围权限').count(), 0);
  } finally { await page.close(); }
}

async function verifyReviewNavigation(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  let writes = 0;
  try {
    const previous = 't23-previous';
    const current = 't23-evidence';
    await mockApi(page, (path, request, send) => {
      if (request.method() !== 'GET') return;
      for (const id of [previous, current]) {
        if (path === '/api/v1/submissions/' + id) {
          return send({ ...submission(false), id, content: '提交 ' + id, nextBoundaryAt: null });
        }
      }
    }, () => { writes++; });
    await page.goto(origin + '/admin/reviews/' + previous);
    await page.getByText('提交 ' + previous).waitFor();
    await page.evaluate((id) => {
      history.pushState({ ...history.state, idx: (history.state?.idx ?? 0) + 1 }, '', '/admin/reviews/' + id);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, current);
    await page.getByText('提交 ' + current).waitFor();
    const returnButton = page.getByRole('button', { name: /^退\s*回$/ });
    await returnButton.click();
    await page.getByRole('textbox', { name: '退回原因' }).fill('只属于当前提交的退回原因');
    await page.goBack();
    await page.getByText('提交 ' + previous).waitFor();
    assert.equal(await page.getByRole('dialog').isVisible(), false, '浏览器返回时不能复用另一条提交的弹窗');
    await returnButton.click();
    assert.equal(await page.getByRole('textbox', { name: '退回原因' }).inputValue(), '');
    assert.equal(writes, 0, '切换提交不会发送审核命令');
  } finally { await page.close(); }
}

// 待办明细继承汇总范围，并按接口返回的资源权限控制链接。
// 同一轮渲染内的重复确认只能发出一次审核请求。
async function verifyReviewSingleConfirmation(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const api = '/api/v1/submissions/t23-evidence';
  const writes = [];
  let decided = false;
  let allowReply;
  const reply = new Promise((resolve) => { allowReply = resolve; });
  try {
    await mockApi(page, (path, request, send) => {
      if (path === api) return send({ ...submission(false), nextBoundaryAt: null, allowedCommands: decided ? [] : ['REVIEW'] });
      if (path === api + '/review') {
        writes.push(request.postDataJSON());
        return reply.then(() => {
          decided = true;
          return send({ ...submission(false), allowedCommands: [] });
        });
      }
    });
    await page.goto(origin + '/admin/reviews/t23-evidence');
    await page.getByRole('button', { name: /^通\s*过$/ }).click();
    const sent = page.waitForRequest((request) => new URL(request.url()).pathname === api + '/review');
    await page.getByRole('dialog').getByRole('button', { name: /^确\s*定$/ })
      .evaluate((button) => { button.click(); button.click(); });
    await sent;
    allowReply();
    await page.getByRole('button', { name: /^通\s*过$/ }).waitFor({ state: 'hidden' });
    assert.deepEqual(writes, [{ revision: 4, decision: 'APPROVE' }]);
  } finally { allowReply(); await page.close(); }
}

async function verifyWorkbenchScopeNavigation(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const scope = '?planId=fixture-plan&deptId=fixture-dept';
  const requests = [];
  try {
    await mockApi(page, (path, request, send) => {
      if (!path.startsWith('/api/v1/workbench/')) return;
      const { searchParams } = new URL(request.url());
      requests.push({ path, planId: searchParams.get('planId'), deptId: searchParams.get('deptId') });
      if (path.endsWith('/todos')) return send({ asOf: iso(now), pendingApprovals: 0,
        pendingReviews: 0, expiredReviews: 1, pendingClosures: 0 });
      if (path.endsWith('/expired-reviews')) return send({ asOf: iso(now), ...pageData([{
        id: 'fixture-submission', planId: 'fixture-plan', planName: '受限计划', employeeName: '验收员工',
        taskTitle: '受限实践', submittedAt: iso(now), reviewUntil: iso(now),
        canReadPlan: false, canReadSubmission: false,
      }]) });
    });
    await page.goto(origin + '/workbench' + scope);
    await page.getByRole('link', { name: /审核已截止/ }).click();
    await page.waitForURL(origin + '/workbench/expired-reviews' + scope);
    const row = page.getByRole('row', { name: /受限计划.*受限实践/ });
    await row.waitFor();
    assert.equal(await row.getByRole('link').count(), 0);
    await page.getByRole('link', { name: '返回待办工作台' }).click();
    await page.waitForURL(origin + '/workbench' + scope);
    await page.getByRole('link', { name: /审核已截止/ }).waitFor();
    assert.deepEqual([...new Set(requests.map(({ path }) => path))], [
      '/api/v1/workbench/todos', '/api/v1/workbench/expired-reviews',
    ]);
    for (const { planId, deptId } of requests) {
      assert.equal(planId, 'fixture-plan');
      assert.equal(deptId, 'fixture-dept');
    }
  } finally { await page.close(); }
}

async function verifyScopedWorkspaces(browser, origin) {
  const workspaces = [
    { permissions: ['training:plan:create', 'job:read'], route: '/admin/jobs', endpoint: '/api/v1/jobs',
      link: '作业任务中心', button: '刷新作业' },
    { permissions: ['training:plan:reassign-mentor'], route: '/admin/mentor-assignments',
      endpoint: '/api/v1/training-plans/mentor-assignments', link: '导师替换', button: '刷新名单' },
  ];
  for (const { permissions, route, endpoint, link, button } of workspaces) {
    const allowed = await browser.newPage();
    const forbidden = await browser.newPage();
    try {
      await mockApi(allowed, (path, request, send) =>
        path === endpoint && request.method() === 'GET' ? send(pageData([])) : undefined,
      undefined, { ...user, permissionCodes: permissions });
      const response = allowed.waitForResponse((result) => new URL(result.url()).pathname === endpoint && result.ok());
      await allowed.goto(origin + route);
      await response;
      await allowed.getByRole('link', { name: link, exact: true }).waitFor();
      await allowed.getByRole('button', { name: button }).waitFor();

      await mockApi(forbidden, () => undefined, undefined, { ...user, permissionCodes: route === '/admin/jobs'
        ? ['workspace:admin', 'training:plan:create'] : ['workspace:admin'] });
      await forbidden.goto(origin + route);
      await forbidden.getByText('没有此工作台的访问权限').waitFor();
      assert.equal(await forbidden.getByRole('link', { name: link, exact: true }).count(), 0);
    } finally {
      await allowed.close();
      await forbidden.close();
    }
  }
}

async function verifyCourseToolbarAndConfirmation(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 950, height: 850 } });
  page.setDefaultTimeout(12000);
  const category = { id: 'fixture-category', name: '通用培训', status: 'ACTIVE' };
  let course = { id: 'fixture-course', title: '安全培训入门', categoryId: category.id, status: 'ACTIVE' };
  const writes = [];
  try {
    await mockApi(page, (path, request, send) => {
      if (path === '/api/v1/course-categories') return send(pageData([category]));
      if (path === '/api/v1/courses') return send(pageData([course]));
      if (path === '/api/v1/courses/' + course.id && request.method() === 'PATCH') {
        const changes = request.postDataJSON();
        writes.push(changes);
        course = { ...course, ...changes };
        return send(course);
      }
    }, undefined, { ...user, permissionCodes: ['workspace:admin', 'resource:read'],
      globalPermissionCodes: ['resource:course:manage'] });
    await page.goto(origin + '/admin/resources/courses');
    const toolbar = page.getByRole('group', { name: '课程筛选与操作' });
    await toolbar.getByRole('button', { name: '新增课程' }).waitFor();
    const tops = await toolbar.locator(':scope > *').evaluateAll((controls) => controls.map((control) => control.getBoundingClientRect().top));
    assert.equal(tops.length, 4);
    assert(Math.max(...tops) - Math.min(...tops) <= 2, '搜索、状态、分类与新增应保持同一行');

    const row = page.getByRole('row', { name: /安全培训入门/ });
    await row.getByRole('button', { name: '编辑' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: '状态' }).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: /^停用$/ }).click();
    const save = dialog.getByRole('button', { name: /^保\s*存$/ });
    await save.click();
    await dialog.getByText('停用「安全培训入门」？').waitFor();
    assert.deepEqual(writes, []);
    await dialog.getByRole('button', { name: '返回编辑' }).click();
    await save.waitFor();
    assert.deepEqual(writes, []);
    await save.click();
    // 模拟同一轮事件中的重复确认，确保忙碌样式更新前也只有一次写入。
    await dialog.getByRole('button', { name: '确认停用' }).evaluate((button) => {
      button.click();
      button.click();
    });
    await row.getByText('停用', { exact: true }).waitFor();
    assert.deepEqual(writes, [{ status: 'INACTIVE' }]);
  } finally { await page.close(); }
}

async function verifyCourseVersionMigration(browser, origin) {
  const category = { id: 'migration-category', name: '验收分类', status: 'ACTIVE' };
  const course = { id: 'migration-course', title: '验收课程', categoryId: category.id, status: 'ACTIVE' };
  const file = { id: 'migration-file', originalName: 'course.pdf', mime: 'application/pdf', sizeBytes: 12 };
  let version = { id: 'migration-version', courseId: course.id, versionNo: 1, revision: 1, title: course.title,
    status: 'DRAFT', publishedAt: null, unpublishedAt: null, summary: '', content: '课程正文',
    estimatedMinutes: 5, fileIds: [], contentBlockedAt: null };
  const api = '/api/v1/course-versions/' + version.id;
  const history = '/admin/resources/courses/' + course.id + '/versions';
  const files = '/api/v1/files';
  const calls = [];
  let finishUpload;
  const uploading = new Promise((resolve) => { finishUpload = resolve; });
  let denyMetadata = false;
  let finishMetadata;
  const metadataRecheck = new Promise((resolve) => { finishMetadata = resolve; });
  const respond = async (url, request, send, route) => {
    if (url === '/api/v1/course-categories') {
      const page = Number(new URL(request.url()).searchParams.get('page'));
      const item = page === 1 ? { id: 'earlier-category', name: '第一页分类', status: 'ACTIVE' } : category;
      return send({ ...pageData([item]), total: 2, page });
    }
    if (url === '/api/v1/courses/' + course.id) return send(course);
    if (url === '/api/v1/courses/' + course.id + '/versions') return send(pageData([version]));
    if (url === api) return send(version);
    if (url === files && request.method() === 'POST') { await uploading; return send(file); }
    if (url === files + '/' + file.id) {
      if (!denyMetadata) return send(file);
      await metadataRecheck;
      return route.fulfill({ status: 404, json: { code: 404, msg: '附件不可用', data: null, requestId: 'course-migration' } });
    }
    if (url === files + '/' + file.id + '/download') return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4 test' });
    if ([api + '/draft', api + '/publish', api + '/unpublish'].includes(url)) {
      const data = request.postDataJSON();
      assert.equal(data.revision, version.revision);
      const action = url.slice(api.length + 1);
      calls.push({ action, data });
      const changes = action === 'draft' ? data : action === 'publish' ? { status: 'PUBLISHED', publishedAt: iso(now) }
        : { status: 'UNPUBLISHED', unpublishedAt: iso(now) };
      version = { ...version, ...changes, revision: version.revision + 1 };
      return send(version);
    }
    return route.fulfill({ status: 404, json: { code: 404, msg: 'Unexpected request', requestId: 'course-migration' } });
  };
  const viewer = { ...user, permissionCodes: ['workspace:admin', 'resource:read'] };
  const editor = await browser.newPage();
  editor.setDefaultTimeout(12000);
  try {
    await mockApi(editor, respond, undefined, { ...viewer, globalPermissionCodes: ['resource:course:manage'] });
    await editor.goto(origin + history);
    await editor.getByRole('link', { name: '编辑草稿' }).click();
    const save = editor.getByRole('button', { name: '保存草稿' });
    const upload = editor.waitForRequest((request) => new URL(request.url()).pathname === files && request.method() === 'POST');
    await editor.locator('input[type=file]').setInputFiles({ name: file.originalName, mimeType: file.mime, buffer: Buffer.from('%PDF-1.4 test') });
    await upload;
    assert.equal(await save.isDisabled(), true);
    finishUpload();
    await editor.getByText(file.originalName, { exact: true }).waitFor();
    const download = editor.waitForEvent('download');
    await editor.getByRole('button', { name: /^下\s*载$/ }).click();
    assert.equal((await download).suggestedFilename(), file.originalName);
    await save.click();
    await editor.getByText('已保存 · 修订 2').waitFor();
    // 重新打开草稿时，旧附件名称和下载按钮等待服务端重新确认。
    await editor.getByRole('link', { name: '返回版本列表' }).click();
    denyMetadata = true;
    await editor.getByRole('link', { name: '编辑草稿' }).click();
    await editor.getByText('读取附件…').waitFor();
    assert.equal(await editor.getByText(file.originalName, { exact: true }).count(), 0);
    finishMetadata();
    await editor.getByText('附件不可用').waitFor();
    assert.equal(await editor.getByRole('button', { name: /^下\s*载$/ }).count(), 0);
    await editor.getByRole('button', { name: '移除附件' }).click();
    await editor.getByRole('button', { name: '确认移除' }).click();
    await save.click();
    await editor.getByText('已保存 · 修订 3').waitFor();
    assert.deepEqual(calls.map(({ data }) => data.fileIds), [[file.id], []]);
  } finally { finishUpload(); finishMetadata(); await editor.close(); }

  const publisher = await browser.newPage();
  publisher.setDefaultTimeout(12000);
  try {
    await mockApi(publisher, respond, undefined, { ...viewer, globalPermissionCodes: ['resource:course:publish'] });
    await publisher.goto(origin + history + '/' + version.id);
    await publisher.getByRole('button', { name: '发布版本' }).click();
    await publisher.getByText('发布此版本？', { exact: true }).waitFor();
    assert.equal(calls.length, 2);
    await publisher.getByRole('button', { name: /^确\s*定$/ }).click();
    await publisher.getByText('版本已发布', { exact: true }).waitFor();
    assert.equal(await publisher.getByText('版本已下架', { exact: true }).count(), 0);
    // 发布成功后同一页面按最新修订提供下架入口，发布结果不能锁住下一条命令。
    await publisher.getByRole('button', { name: '下架版本' }).click();
    const dialog = publisher.getByRole('dialog', { name: '下架版本' });
    await dialog.getByRole('textbox', { name: '下架理由' }).fill('验收状态流转');
    await dialog.getByRole('button', { name: '确认下架' }).click();
    await publisher.getByText('版本已下架', { exact: true }).waitFor();
    await publisher.getByText('课程正文', { exact: true }).waitFor();
    assert.deepEqual(calls.slice(-2), [
      { action: 'publish', data: { revision: 3 } },
      { action: 'unpublish', data: { revision: 4, reason: '验收状态流转' } },
    ]);
  } finally { await publisher.close(); }
}

// 接到草稿回执时只在当前课程版本页导航。
async function verifyCourseDraftResponseAfterLeaving(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const path = '/api/v1/courses/course-a';
  const versions = '/admin/resources/courses/course-a/versions';
  let allowReply;
  const reply = new Promise((resolve) => { allowReply = resolve; });
  try {
    await mockApi(page, (url, request, send) => {
      if (url === '/api/v1/courses') return send(pageData([]));
      if (url === '/api/v1/course-categories') return send(pageData([{ id: 'c', name: '分类', status: 'ACTIVE' }]));
      if (url === path) return send({ id: 'course-a', title: '课程甲', categoryId: 'c', status: 'ACTIVE' });
      if (url === path + '/versions') {
        return request.method() === 'POST' ? reply.then(() => send({ id: 'late-draft' })) : send(pageData([]));
      }
    }, undefined, { ...user, permissionCodes: ['workspace:admin', 'resource:read'], globalPermissionCodes: ['resource:course:manage'] });
    await page.goto(origin + versions);
    const isCreate = (request) => new URL(request.url()).pathname === path + '/versions' && request.method() === 'POST';
    const sent = page.waitForRequest(isCreate);
    await page.getByRole('button', { name: '新建草稿' }).click();
    await sent;
    await page.getByRole('link', { name: '返回课程列表' }).click();
    const listing = origin + '/admin/resources/courses';
    await page.waitForURL(listing);
    const responded = page.waitForResponse((response) => isCreate(response.request()));
    allowReply();
    await (await responded).finished();
    // 让客户端处理返回结果和导航，再检查是否仍位于用户主动选择的页面。
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(page.url(), listing);
  } finally { allowReply(); await page.close(); }
}

async function verifyPlanRoutePermissions(browser, origin) {
  const planRoot = '/admin/plans';
  const cases = [
    { permission: 'create', endpoint: 'training-plans', entry: '新建计划', denied: '/new/quick', error: '当前账号没有快速下发权限' },
    { permission: 'approve', endpoint: 'plan-approvals', entry: '审批范围', denied: '/new', error: '当前账号没有创建培训计划的权限' },
    { permission: 'transfer-owner', endpoint: 'training-plans/transfer-candidates', entry: '刷新待接管计划',
      denied: '/approvals', error: '当前账号没有培训计划审批权限' },
  ];
  for (const { permission, endpoint, entry, denied, error } of cases) {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    try {
      await mockApi(page, (url, _request, send) => {
        if (url === '/api/v1/' + endpoint) return send(pageData([]));
      }, undefined, { ...user, permissionCodes: ['training:plan:' + permission] });
      // 角色入口既要渲染正确的页面，也只能请求该入口对应的列表接口。
      const loading = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/' + endpoint);
      await page.goto(origin + planRoot);
      assert.equal((await loading).status(), 200);
      await page.getByLabel(entry).or(page.getByRole('button', { name: entry, exact: true })).waitFor();
      if (permission === 'create') {
        await page.getByRole('button', { name: '新建计划', exact: true }).click();
        await page.getByRole('button', { name: '创建草稿' }).waitFor();
        await page.getByRole('link', { name: '返回培训计划' }).click();
        await page.waitForURL(origin + planRoot);
      }
      await page.goto(origin + planRoot + denied);
      await page.getByText(error, { exact: true }).waitFor();
    } finally { await page.close(); }
  }
}

async function verifyQuickPlanMigration(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const planRoot = '/admin/plans';
  const api = '/api/v1/training-plans';
  const id = 'migration-quick-plan';
  const previewId = 'migration-roster';
  const employee = { id: 'migration-employee', displayName: '验收员工', employeeNo: 'TEST-01', deptId: 'migration-dept' };
  const plan = { id, name: '快速培训验收', mode: 'QUICK', ownerId: user.id, memberCount: 0,
    startAt: iso(now), dueAt: iso(cutoff), reviewUntil: iso(cutoff), approvals: [], allowedCommands: [] };
  const attempts = [];
  const selection = { mode: 'ALL_MATCHING', filter: { status: 'ACTIVE' }, excludedIds: [] };
  let previews = 0;
  try {
    await mockApi(page, (url, request, send, route) => {
      if (url === api && request.method() === 'POST') return send({ ...plan, status: 'DRAFT', revision: 1 });
      if (url === api + '/quick-course-options') return send(pageData([{ id: 'course-version', title: '快速培训资料', versionNo: 1 }]));
      if (url === api + '/employee-options') return send(pageData([employee]));
      if (url === api + '/employee-filters') return send({ departments: [], positions: [] });
      if (url === api + '/' + id + '/draft' && request.method() === 'PUT') {
        const data = request.postDataJSON();
        assert.equal(data.revision, 1);
        assert.deepEqual(data.courseVersionIds, ['course-version']);
        assert.deepEqual(data.selection, selection);
        return send({ ...plan, status: 'DRAFT', revision: 2 });
      }
      if (url === '/api/v1/employees/selection-preview') {
        previews++;
        assert.deepEqual(request.postDataJSON(), { planId: id, revision: 2, selection });
        return send({ previewId, count: 1, sample: [employee], expiresAt: iso(cutoff) });
      }
      if (url === api + '/' + id + '/direct-publish') {
        attempts.push({ key: request.headers()['idempotency-key'], data: request.postDataJSON() });
        if (attempts.length === 1) return route.fulfill({ status: 503,
          json: { code: 50300, msg: '验收模拟暂时失败', data: null, requestId: 'migration' } });
        return send({ id, status: 'PUBLISHING', revision: 3 });
      }
      if (url === api + '/' + id) return send({ ...plan, draft: null, status: 'ACTIVE', revision: 4 });
    }, undefined, { ...user, permissionCodes: ['training:plan:create', 'training:plan:direct-publish'] });
    await page.goto(origin + planRoot + '/new/quick');
    await page.getByLabel('计划名称').fill(plan.name);
    await page.getByRole('link', { name: '返回培训计划' }).click();
    const leave = page.getByRole('dialog', { name: '放弃未保存的计划修改？' });
    await leave.getByRole('button', { name: /取\s*消/ }).click();
    assert.equal(await page.getByLabel('计划名称').inputValue(), plan.name);
    await page.getByLabel('课程版本').click();
    await page.getByText('快速培训资料 v1', { exact: true }).click();
    await page.getByRole('button', { name: '全选当前筛选' }).click();
    await page.getByRole('button', { name: '预览并下发' }).click();
    const confirm = page.getByRole('dialog', { name: '确认下发 · 1 人' });
    await confirm.getByText(employee.displayName).waitFor();
    await confirm.getByRole('button', { name: '确认下发' }).click();
    await confirm.getByText('验收模拟暂时失败').waitFor();
    await confirm.getByRole('button', { name: '确认下发' }).click();
    await page.waitForURL(origin + planRoot + '/' + id);
    await page.getByRole('heading', { name: '快速培训验收 · 已激活' }).waitFor();
    // 不更换名单或修订时，失败后重试应发送相同请求和幂等键。
    assert.equal(previews, 1);
    assert.equal(attempts.length, 2);
    assert.ok(attempts[0].key);
    assert.deepEqual(attempts[0].data, { revision: 2, previewId });
    assert.deepEqual(attempts[1], attempts[0]);
  } finally { await page.close(); }
}

// 控制接口响应顺序，验证旧筛选退出后无法覆盖新名单、页码和已选员工。
async function verifyEmployeeSelectionWithOutOfOrderResponses(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const options = '/api/v1/training-plans/employee-options';
  let releaseOld;
  const delayed = new Promise((resolve) => { releaseOld = resolve; });
  const employee = (name) => ({ id: name, displayName: name, employeeNo: name, deptId: 'closure-dept' });
  const oldTerm = 'older-filter';
  const newTerm = 'newer-filter';
  let writes = 0;
  try {
    await mockApi(page, (path, request, send) => {
      if (path.endsWith('/employee-filters')) return send({ departments: [], positions: [] });
      if (path.endsWith('/quick-course-options')) return send(pageData([]));
      if (path !== options) return;
      const keyword = new URL(request.url()).searchParams.get('keyword');
      if (keyword === oldTerm) return delayed.then(() => send(pageData([employee('已过时结果')])).catch(() => {}));
      return send(pageData(keyword === newTerm ? [employee('当前验收员工')] : []));
    }, () => { writes++; }, { ...user, permissionCodes: ['training:plan:create', 'training:plan:direct-publish'] });
    await page.goto(origin + '/admin/plans/new/quick');
    const search = page.getByRole('textbox', { name: '员工姓名或工号' });
    const oldSent = page.waitForRequest((request) => new URL(request.url()).searchParams.get('keyword') === oldTerm);
    await search.fill(oldTerm);
    const oldRequest = await oldSent;
    const oldCancelled = page.waitForEvent('requestfailed', { predicate: (request) => request === oldRequest });
    await search.fill(newTerm);
    const current = page.getByRole('row', { name: /当前验收员工/ });
    await current.getByRole('checkbox').check();
    await oldCancelled;
    releaseOld();
    await page.getByText('显式选择 1 人').waitFor();
    assert.equal(await current.getByRole('checkbox').isChecked(), true);
    assert.equal(await page.getByText('已过时结果').count(), 0);
    const params = new URL(page.url()).searchParams;
    assert.equal(params.get('staffKeyword'), newTerm);
    assert.equal(params.get('staffPage'), '1');
    assert.equal(writes, 0);
  } finally { releaseOld(); await page.close(); }
}

async function verifyFrozenPlanTaskEstimate(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  try {
    await mockApi(page, (path, request, send) => {
      if (path === '/api/v1/training-plans/t23-frozen' && request.method() === 'GET') {
        return send({ id: 't23-frozen', name: '培训计划', mode: 'PHASED', status: 'PENDING', revision: 3,
          ownerId: 't23-planner', memberCount: 20, expectedTaskCount: 40, templateVersionId: 't23-template',
          startAt: iso(now), dueAt: iso(cutoff), reviewUntil: iso(cutoff), draft: null, approvals: [], allowedCommands: [] });
      }
    }, undefined, { ...user, permissionCodes: ['training:plan:approve'] });
    await page.goto(origin + '/admin/plans/t23-frozen');
    await page.getByText('冻结成员 20 人').waitFor();
    await page.getByText('预计任务总数 40 项').waitFor();
  } finally { await page.close(); }
}

async function verifyDownlistedDraftWarning(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const id = 'm41-downlisted', revision = 2, previewId = 'm41-preview';
  const url = '/api/v1/training-plans/' + id;
  const draft = { name: '下架验证计划', startAt: iso(now), dueAt: iso(cutoff), templateVersionId: 'm41-template',
    approverId: 'm41-approver', mentorId: null, reviewGraceDays: 0, selection: { mode: 'EXPLICIT', ids: ['employee-1'] } };
  const message = '模板中存在不可引用的课程版本，请更换模板';
  const submits = [];
  try {
    await mockApi(page, (path, request, send, route) => {
      if (path === url && request.method() === 'GET') {
        return send({ id, mode: 'PHASED', status: 'DRAFT', revision, ownerId: user.id, memberCount: 0,
          ...draft, draft, approvals: [], allowedCommands: ['SUBMIT'] });
      }
      if (path === url + '/definition-options' || path === url + '/assignee-options' || path === '/api/v1/employees') {
        return send(pageData([]));
      }
      if (path === '/api/v1/employees/selection-preview' && request.method() === 'POST') {
        return send({ previewId, count: 1, sample: [{ displayName: '验收员工' }], expiresAt: iso(cutoff) });
      }
      if (path === url + '/submit' && request.method() === 'POST') {
        submits.push(request.postDataJSON());
        return route.fulfill({ status: 409, json: { code: 40900, msg: message, data: { reason: 'RESOURCE_UNAVAILABLE' }, requestId: 'm41' } });
      }
    }, undefined, { ...user, permissionCodes: ['training:plan:create'] });
    await page.goto(origin + '/admin/plans/' + id);
    await page.getByRole('button', { name: '预览名单' }).click();
    await page.getByRole('button', { name: '确认名单并提交审批' }).click();
    await page.getByRole('alert').filter({ hasText: message }).waitFor();
    await page.getByText('名单预览 · 1 人', { exact: true }).waitFor();
    assert.deepEqual(submits, [{ revision, previewId }]);
    assert.equal(new URL(page.url()).pathname, '/admin/plans/' + id);
  } finally { await page.close(); }
}

async function verifyEmployeeImportMigration(browser, origin) {
  const path = '/admin/jobs/imports';
  const api = '/api/v1/jobs/employee-import';
  const id = 'migration-import-job';
  const files = '/api/v1/files';
  const writes = [];
  let uploads = 0;
  let attempt = 1;
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  try {
    await mockApi(page, (url, request, send, route) => {
      if (url === api + '/template' || url === files + '/migration-report/download') {
        return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: 'fixture' });
      }
      if (url === files && request.method() === 'POST') {
        uploads++;
        return send({ id: 'migration-workbook' });
      }
      if (url === api && request.method() === 'POST') {
        writes.push({ key: request.headers()['idempotency-key'], payload: request.postDataJSON() });
        if (writes.length === 1) return route.fulfill({ status: 503,
          json: { code: 50300, msg: '导入提交暂未确认', data: null, requestId: 'migration' } });
        return send({ jobId: id, status: 'QUEUED', attempt });
      }
      if (url === api) return send(pageData([]));
      if (url === api + '/' + id + '/retry') {
        assert.deepEqual(request.postDataJSON(), { expectedAttempt: 1 });
        attempt++;
        return send({ jobId: id, status: 'RETRY_PENDING', attempt });
      }
      if (url === api + '/' + id) return send({ id, type: 'EMPLOYEE_IMPORT', requesterName: user.displayName,
        fileName: 'migration.xlsx', attempt, status: attempt === 1 ? 'FAILED' : 'RUNNING', expectedCount: 3,
        successCount: 1, failedCount: 1, failureReason: attempt === 1 ? 'PROCESSING_FAILED' : null,
        createdAt: iso(now), finishedAt: null, retryable: attempt === 1, errorFileId: attempt === 1 ? 'migration-report' : null });
    }, undefined, { ...user, permissionCodes: ['employee:manage', 'employee:import', 'job:read'] });
    await page.goto(origin + path);
    const template = page.waitForEvent('download');
    await page.getByRole('button', { name: '下载员工导入模板' }).click();
    assert.equal((await template).suggestedFilename(), '员工导入模板.xlsx');
    await page.locator('input[type=file]').setInputFiles({ name: 'migration.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from('fixture') });
    const start = page.getByRole('button', { name: '开始导入' });
    await start.click();
    await page.getByText('导入提交暂未确认', { exact: true }).waitFor();
    await start.click();
    await page.waitForURL(origin + path + '/' + id);
    // 响应失败后直接重试，复用已上传的工作簿和同一个幂等键。
    assert.equal(uploads, 1);
    assert.equal(writes.length, 2);
    assert.ok(writes[0].key);
    assert.deepEqual(writes[0].payload, { fileId: 'migration-workbook' });
    assert.deepEqual(writes[1], writes[0]);
    const report = page.waitForEvent('download');
    await page.getByRole('button', { name: /员工导入失败明细.xlsx/ }).click();
    assert.equal((await report).suggestedFilename(), '员工导入失败明细.xlsx');
    await page.getByRole('button', { name: '重试导入' }).click();
    await page.getByText('重试本次导入？', { exact: true }).waitFor();
    await page.getByRole('button', { name: /^确\s*定$/ }).click();
    await page.getByText('导入中', { exact: true }).waitFor();
    await page.getByRole('link', { name: '返回员工导入' }).click();
    await page.waitForURL(origin + path);
  } finally { await page.close(); }

  const restricted = await browser.newPage();
  try {
    let importsRequested = 0;
    await mockApi(restricted, (url) => { if (url.startsWith(api)) importsRequested++; }, undefined,
      { ...user, permissionCodes: ['workspace:admin', 'employee:manage', 'job:read'] });
    await restricted.goto(origin + path + '/' + id);
    await restricted.getByText('没有此工作台的访问权限', { exact: true }).waitFor();
    assert.equal(importsRequested, 0);
    assert.equal(await restricted.getByRole('link', { name: '员工导入', exact: true }).count(), 0);
  } finally { await restricted.close(); }
}

async function verifyImportProgressAfterReload(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const id = 'm41-import';
  let successCount = 25;
  let writes = 0;
  try {
    await mockApi(page, (path, request, send) => {
      if (path !== '/api/v1/jobs/employee-import/' + id || request.method() !== 'GET') return;
      const finished = successCount === 49;
      return send({ id, type: 'EMPLOYEE_IMPORT', requesterName: user.displayName, fileName: 'm41.xlsx', attempt: 1,
        status: finished ? 'PARTIAL_SUCCESS' : 'RUNNING', expectedCount: 50, successCount, failedCount: finished ? 1 : 0,
        failureReason: null, createdAt: iso(now), finishedAt: finished ? iso(cutoff) : null,
        retryable: false, errorFileId: finished ? 'm41-report' : null });
    }, () => { writes++; }, { ...user, permissionCodes: ['employee:manage', 'employee:import', 'job:read'] });
    await page.goto(origin + '/admin/jobs/imports/' + id);
    await page.getByText('导入中', { exact: true }).waitFor();
    await page.getByText('25', { exact: true }).waitFor();
    successCount = 49;
    await page.reload();
    await page.getByText('部分成功', { exact: true }).waitFor();
    await page.getByText('49', { exact: true }).waitFor();
    await page.getByRole('button', { name: '员工导入失败明细.xlsx', exact: false }).waitFor();
    assert.equal(writes, 0);
  } finally { await page.close(); }
}

async function verifyPersonalPasswordChange(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const admin = { ...user, username: 'account-fixture', permissionCodes: ['workspace:admin'] };
  const initial = 'fixture-old-password', replacement = 'fixture-new-password';
  let password = initial;
  let token = 'before-password-change';
  let changes = 0;
  let logouts = 0;
  try {
    await page.route('**/health/ready', (route) =>
      route.fulfill({ json: { code: 0, msg: 'success', data: { status: 'UP' }, requestId: 'account' } }));
    await page.route('**/api/v1/auth/**', async (route) => {
      const request = route.request();
      const action = new URL(request.url()).pathname.split('/').at(-1);
      const ok = (data) => route.fulfill({ json: { code: 0, msg: 'success', data, requestId: 'account' } });
      const fail = (status, msg, reason) => route.fulfill({ status, json: { code: status, msg, data: { reason }, requestId: 'account' } });
      const unauthenticated = () => fail(401, '请重新登录', 'SESSION_REVOKED');
      const session = () => ({ accessToken: token, expiresIn: 3600, user: admin });
      if (action === 'refresh') return token ? ok(session()) : unauthenticated();
      if (action === 'me') return token && request.headers().authorization === 'Bearer ' + token ? ok(admin) : unauthenticated();
      if (action === 'logout' && request.method() === 'POST') {
        logouts++;
        token = null;
        return ok(null);
      }
      if (action === 'login' && request.method() === 'POST') {
        if (request.postDataJSON()?.password !== password) return fail(401, '用户名或密码错误', 'UNAUTHENTICATED');
        token = 'after-password-change';
        return ok(session());
      }
      if (action === 'password' && request.method() === 'PATCH') {
        assert.equal(request.headers().authorization, 'Bearer before-password-change');
        assert.deepEqual(Object.keys(request.postDataJSON()).sort(), ['newPassword', 'oldPassword']);
        changes++;
        const { oldPassword, newPassword } = request.postDataJSON();
        if (oldPassword !== password) return fail(422, '原密码不正确', 'VALIDATION_FAILED');
        password = newPassword;
        token = null;
        return ok(null);
      }
      return route.fulfill({ status: 404 });
    });
    await page.goto(origin + '/admin');
    const logout = page.getByRole('button', { name: '退出登录' });
    const logoutDialog = page.getByRole('dialog', { name: '确认退出登录？' });
    await logout.click();
    await logoutDialog.getByText('退出后需要重新登录才能继续使用工作台。').waitFor();
    assert.equal(logouts, 0);
    await logoutDialog.getByRole('button', { name: /^取\s*消$/ }).click();
    await logoutDialog.waitFor({ state: 'hidden' });
    assert.equal(logouts, 0);
    await page.getByRole('button', { name: '个人中心' }).click();
    const dialog = page.getByRole('dialog', { name: '个人中心' });
    const change = dialog.getByRole('button', { name: '修改密码' });
    const old = dialog.getByLabel('当前密码', { exact: true });
    const confirm = dialog.getByLabel('确认新密码', { exact: true });
    await dialog.getByText(admin.username).waitFor();
    await old.fill('incorrect-password');
    await dialog.getByLabel('新密码', { exact: true }).fill(replacement);
    await confirm.fill('different-password');
    await change.click();
    await dialog.getByText('两次输入的新密码不一致').waitFor();
    assert.equal(changes, 0);
    await confirm.fill(replacement);
    await change.click();
    const passwordConfirmation = page.getByRole('dialog', { name: '确认修改密码？' });
    await passwordConfirmation.getByText('修改密码后，所有设备上的会话都会退出，请使用新密码重新登录。').waitFor();
    assert.equal(changes, 0);
    await passwordConfirmation.getByRole('button', { name: '返回编辑' }).click();
    await old.waitFor();
    assert.equal(await old.inputValue(), 'incorrect-password');
    assert.equal(await confirm.inputValue(), replacement);
    assert.equal(changes, 0);
    await change.click();
    await passwordConfirmation.getByRole('button', { name: '确认修改密码' }).click();
    await dialog.getByRole('alert').filter({ hasText: '原密码不正确' }).waitFor();
    await old.fill(initial);
    await change.click();
    assert.equal(changes, 1);
    await passwordConfirmation.getByRole('button', { name: '确认修改密码' }).click();
    await page.waitForURL('**/login');
    await page.getByText('密码已修改，请使用新密码登录').waitFor();
    assert.equal(changes, 2);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('eltd:tab-account')), null);
    const login = page.getByRole('button', { name: /^登\s*录$/ });
    await page.getByLabel('工号 / 管理员用户名', { exact: true }).fill(admin.username);
    await page.getByLabel('密码', { exact: true }).fill(initial);
    await login.click();
    await page.getByText('用户名或密码错误').waitFor();
    await page.getByLabel('密码', { exact: true }).fill(replacement);
    await login.click();
    await page.waitForURL('**/admin');
    await page.getByRole('button', { name: '个人中心' }).waitFor();
    await logout.click();
    await logoutDialog.getByRole('button', { name: '确认退出' }).click();
    await page.waitForURL('**/login');
    assert.equal(logouts, 1);
  } finally { await page.close(); }
}

async function verifySystemRoleTypes(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const role = (id, name, permissionCodes = []) => ({ id, code: id, name, status: 'ACTIVE', permissionCodes });
  const roles = [role('admin', '系统管理员'), role('eltd:employee', '员工'), role('eltd:mentor', '导师', ['practice:review']),
    role('eltd:training-hr', '培训管理员（HR）'), role('eltd:department-lead', '部门负责人'), role('custom-role', '自定义岗位')];
  const currentUser = { ...user, permissionCodes: ['workspace:admin', 'system:roles'], globalPermissionCodes: ['system:roles'] };
  try {
    // 旧版服务未返回 system 字段，前端仍能识别保留的系统角色编码。
    await mockApi(page, (path, request, send) => {
      if (path === '/api/v1/system/roles') return send(pageData(roles));
      if (path === '/api/v1/system/permissions') return send([{ code: 'practice:review', name: '审核员工实践成果' }]);
    }, undefined, currentUser);
    await page.goto(origin + '/admin/organization');
    for (const item of roles.slice(0, 5)) {
      const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: item.code, exact: true }) });
      await row.getByRole('cell', { name: '系统角色', exact: true }).waitFor();
      assert.equal(await row.getByRole('button', { name: '编辑' }).count(), 0);
    }
    await page.getByText('绑定员工后可查看本人培训、完成学习、提交实践和查看本人档案').waitFor();
    const custom = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'custom-role', exact: true }) });
    await custom.getByRole('cell', { name: '自定义角色', exact: true }).waitFor();
    await custom.getByRole('button', { name: /^编\s*辑$/ }).waitFor();
  } finally { await page.close(); }
}

async function verifyDirectoryHidesRejectedCache(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  let denied = false;
  let releaseIdentity;
  const identityMayRespond = new Promise((resolve) => { releaseIdentity = resolve; });
  const currentUser = { ...user, permissionCodes: ['workspace:admin', 'org:read'], authorizationVersion: 'initial-scope' };
  const path = '/admin/organization';
  const department = { id: 'cache-department', name: '旧范围可见部门', parentId: null, status: 'ACTIVE', children: [] };
  const errorMessage = '部门读取范围已经撤销';
  try {
    await page.route('**/api/v1/**', async (route) => {
      const endpoint = new URL(route.request().url()).pathname;
      const ok = (data) => route.fulfill({ json: { code: 0, msg: 'success', data, requestId: 'directory-cache' } });
      if (endpoint === '/api/v1/auth/me') {
        if (denied) await identityMayRespond;
        return ok(currentUser);
      }
      if (endpoint === '/api/v1/auth/refresh') return ok({ user: currentUser, accessToken: 'directory-fixture', expiresIn: 3600 });
      if (endpoint === '/api/v1/departments/tree') return denied
        ? route.fulfill({ status: 403, json: { code: 403, msg: errorMessage, data: null, requestId: 'directory-cache' } })
        : ok([department]);
      return route.fulfill({ status: 404 });
    });
    await page.goto(origin + path);
    const oldRow = page.getByRole('row', { name: /旧范围可见部门/ });
    await oldRow.waitFor();
    await page.getByRole('link', { name: '管理端', exact: true }).click();
    await page.waitForURL(origin + '/admin');
    denied = true;
    await page.getByRole('link', { name: '组织人员', exact: true }).click();
    await page.getByText(errorMessage, { exact: true }).waitFor();
    // 特意延迟会话权限刷新，先验证表格在收到 403 时已经隐藏旧数据。
    assert.equal(await oldRow.count(), 0);
  } finally { releaseIdentity(); await page.close(); }
}

async function verifyPermissionCacheRevalidation(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  let identityReads = 0;
  let phase = 'initial';
  const job = { id: 'revoked-job', planName: '旧范围可见的计划', status: 'SUCCEEDED', attempt: 1,
    expectedCount: 1, successCount: 1, failedCount: 0, createdAt: iso(now), allowedCommands: [] };
  const mockedUser = { ...user, permissionCodes: ['training:plan:create', 'job:read'] };
  try {
    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const ok = (data) => route.fulfill({ json: { code: 0, msg: 'success', data, requestId: 'cache' } });
      if (path === '/api/v1/auth/me') {
        identityReads++;
        return ok({ ...mockedUser, authorizationVersion: phase === 'reduced' ? 'new-scope' : 'old-scope' });
      }
      if (path === '/api/v1/jobs' && phase === 'denied') {
        return route.fulfill({ status: 403, json: { code: 403, msg: '没有该操作或数据范围的权限', data: { reason: 'FORBIDDEN' }, requestId: 'cache' } });
      }
      if (path === '/api/v1/jobs') return ok(pageData(phase === 'reduced' ? [] : [job]));
      return route.fulfill({ status: 404 });
    });
    await page.goto(origin + '/admin/jobs');
    const previous = page.getByText(job.planName);
    await previous.waitFor();
    const before403 = identityReads;
    phase = 'denied';
    const refreshed = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/auth/me' && response.ok());
    await page.getByRole('button', { name: '刷新作业' }).click();
    await refreshed;
    await page.getByText('没有该操作或数据范围的权限').waitFor();
    await previous.waitFor({ state: 'hidden' });
    assert(identityReads > before403, '403 should refresh the current account');
    phase = 'initial';
    await page.getByRole('button', { name: '刷新作业' }).click();
    await previous.waitFor();
    const beforeFocus = identityReads;
    phase = 'reduced';
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await previous.waitFor({ state: 'hidden' });
    assert(identityReads > beforeFocus, 'window focus should revalidate authorization');
  } finally { await page.close(); }
}

// 验证轮次绑定、失败结果核对及作业终态的成员检查点。
async function verifyPublishJobsMigration(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const path = '/api/v1/jobs';
  const job = { id: 'publish-fixture', planName: '验收下发计划', planId: 'fixture-plan', status: 'FAILED', attempt: 2,
    allowedCommands: ['RETRY'], successCount: 0, failedCount: 1, expectedCount: 1, createdAt: iso(now) };
  const batch = [];
  const single = [];
  const filters = [];
  let complete = false;
  let itemReads = 0;
  const reject = (route) => route.fulfill({ status: 503, json: { code: 503, msg: '验收请求中断', data: null, requestId: 't23' } });
  const requestData = (request) => ({ key: request.headers()['idempotency-key'], body: request.postDataJSON() });
  const confirm = () => page.locator('.ant-popover:visible').getByRole('button', { name: /确\s*定/ });
  try {
    await mockApi(page, (url, request, send, route) => {
      if (url === path) {
        filters.push(new URL(request.url()).searchParams.get('status'));
        return send(pageData([job]));
      }
      if (url === path + '/batch-retry') {
        batch.push(requestData(request));
        if (batch.length === 1) return reject(route);
        return send({ items: [{ jobId: job.id, outcome: 'REPLAYED', attempt: 3, status: 'RETRY_PENDING' }] });
      }
      if (url === path + '/' + job.id) return send(complete ? { ...job, status: 'SUCCEEDED', successCount: 1,
        failedCount: 0, attempt: 3, allowedCommands: [] } : job);
      if (url === path + '/' + job.id + '/items') {
        itemReads++;
        return send(pageData(complete ? [{ id: 'checkpoint', itemKey: '最终成员记录', status: 'SUCCEEDED', updatedAt: iso(now) }] : []));
      }
      if (url === path + '/' + job.id + '/retry') {
        single.push(requestData(request));
        if (single.length === 1) return reject(route);
        complete = true;
        return send({ id: job.id, attempt: 3, status: 'SUCCEEDED' });
      }
      if (url === '/api/v1/training-plans/' + job.planId) return send({ id: job.planId, name: job.planName,
        mode: 'PHASED', ownerId: user.id, jobId: job.id, status: complete ? 'ACTIVE' : 'PUBLISH_FAILED',
        revision: complete ? 4 : 3, memberCount: 0, draft: null, approvals: [], allowedCommands: [] });
    }, undefined, { ...user, permissionCodes: ['job:read', 'training:plan:create'] });
    await page.goto(origin + '/admin/jobs');
    const jobRow = page.getByRole('row', { name: /验收下发计划/ });
    await jobRow.waitFor();
    await page.getByRole('combobox', { name: '作业状态' }).click();
    const filtered = page.waitForResponse((r) => new URL(r.url()).searchParams.get('status') === 'FAILED');
    await page.locator('.ant-select-dropdown:visible').getByText('下发失败', { exact: true }).click();
    await filtered;
    assert(filters.includes('FAILED'));
    await jobRow.getByRole('checkbox').check();
    await page.getByRole('button', { name: '批量重试' }).click();
    await confirm().evaluate((button) => { button.click(); button.click(); });
    const reconcile = page.getByRole('button', { name: '核对批量结果' });
    await reconcile.waitFor();
    assert.equal(batch.length, 1);
    await reconcile.click();
    await page.getByText(/已核对原请求/).waitFor();
    assert(batch[0].key);
    assert.deepEqual(batch[0].body, { items: [{ jobId: job.id, expectedAttempt: 2 }] });
    assert.deepEqual(batch[1], batch[0]);
    await jobRow.getByRole('link', { name: job.planName }).click();
    const retry = page.getByRole('button', { name: '重试作业' });
    await retry.click();
    await confirm().click();
    await page.getByText('验收请求中断').waitFor();
    await retry.click();
    const initialItems = itemReads;
    await confirm().click();
    await page.getByText('最终成员记录').waitFor();
    assert(single[0].key);
    assert.deepEqual(single[0].body, { expectedAttempt: 2 });
    assert.deepEqual(single[1], single[0]);
    assert(itemReads > initialItems);
    await retry.waitFor({ state: 'detached' });

    // 计划页用共享状态文案，并在下发完成后重新读取业务状态。
    complete = false;
    await page.getByRole('link', { name: '查看培训计划' }).click();
    await page.getByText(/下发失败 · 0/).waitFor();
    complete = true;
    await page.getByRole('button', { name: '刷新下发进度' }).click();
    await page.getByRole('heading', { name: /验收下发计划.*已激活/ }).waitFor();
  } finally { await page.close(); }
}

// 导出详情刷新、重试和文件下载均使用当前轮次及服务端授权结果。
async function verifyResultExportMigration(browser, origin) {
  const page = await browser.newPage({ acceptDownloads: true });
  page.setDefaultTimeout(12000);
  const api = '/api/v1/jobs/result-export';
  const job = { id: 'export-fixture', type: 'RESULT_EXPORT', status: 'FAILED', attempt: 2,
    failureReason: 'PROCESSING_FAILED', retryable: true, createdAt: iso(now), successCount: 0 };
  const fileName = '验收导出.csv';
  let state = 'failed';
  const retries = [];
  try {
    await mockApi(page, (url, request, send, route) => {
      if (url === api) return send(pageData([job]));
      if (url === api + '/' + job.id) return state === 'failed' ? send(job) : send({ ...job,
        status: 'SUCCEEDED', attempt: 3, retryable: false, failureReason: null, successCount: 1,
        expiresAt: iso(cutoff), resultFileId: state === 'ready' ? 'export-file' : null, fileName });
      if (url === api + '/' + job.id + '/retry') {
        retries.push(request.postDataJSON());
        state = 'ready';
        return send({ jobId: job.id, status: 'SUCCEEDED', attempt: 3 });
      }
      if (url === '/api/v1/files/export-file/download') return route.fulfill({ contentType: 'text/csv', body: 'employee\nfixture' });
    }, undefined, { ...user, permissionCodes: ['job:read', 'analytics:read', 'analytics:export'] });
    const list = '/admin/jobs/exports';
    await page.goto(origin + list);
    await page.getByRole('link', { name: '查看导出作业' }).click();
    await page.reload();
    await page.getByText('文件生成中断，可重试').waitFor();
    await page.getByRole('button', { name: '重试导出' }).click();
    await page.locator('.ant-popover:visible').getByRole('button', { name: /确\s*定/ }).click();
    const download = page.waitForEvent('download');
    const downloadButton = page.getByRole('button', { name: '下载 ' + fileName });
    await downloadButton.click();
    assert.equal((await download).suggestedFilename(), fileName);
    assert.deepEqual(retries, [{ expectedAttempt: 2 }]);
    state = 'expired';
    await page.getByRole('button', { name: '刷新状态' }).click();
    await page.getByText('当前结果不可下载').waitFor();
    assert.equal(await downloadButton.count(), 0);
    await page.getByRole('link', { name: '返回导出作业' }).click();
    await page.waitForURL(origin + list);
  } finally { await page.close(); }
}

// 无会话时跳转登录，有会话时到达截止时间自动跳转。
async function verifyWorkspaceSessionExpiry(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  let authenticated = false;
  const admin = { ...user, permissionCodes: ['workspace:admin'] };
  try {
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!authenticated || path.endsWith('/me') && !route.request().headers().authorization) {
        return route.fulfill({ status: 401, json: { code: 401, msg: '验收未登录', data: null, requestId: 't23' } });
      }
      const data = path.endsWith('/refresh') ? { user: admin, accessToken: 'expiry-fixture', expiresIn: 3600,
        sessionExpiresAt: iso(now + 60_000) } : path.endsWith('/me') ? admin : {};
      return route.fulfill({ json: { code: 0, msg: 'success', data, requestId: 't23' } });
    });
    await page.goto(origin + '/');
    await page.waitForURL(origin + '/login');
    authenticated = true;
    await page.clock.install({ time: now });
    await page.goto(origin + '/admin');
    await page.getByRole('button', { name: '退出登录' }).waitFor();
    await page.clock.fastForward(61_000);
    await page.waitForURL(origin + '/login');
    await page.getByText('登录已过期，请重新登录').waitFor();
  } finally { await page.close(); }
}

async function verifyExportReceiptWithoutJobAccess(browser, origin) {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  let submitted = false;
  try {
    await mockApi(page, (path, request, send) => {
      if (path.endsWith('/analytics/training/plan-options') || path.endsWith('/analytics/training/members')) return send(pageData([]));
      if (path.endsWith('/analytics/training')) return send({ asOf: iso(now), rows: [], overall: {
        memberCount: 0, completionRate: null, graduatedCount: 0, overdueCount: 0, notGraduatedCount: 0,
      } });
      if (path.endsWith('/jobs/result-export') && request.method() === 'POST') {
        submitted = true;
        return send({ jobId: 'no-job-read', status: 'QUEUED', attempt: 1 });
      }
    }, undefined, { ...user, permissionCodes: ['analytics:read', 'analytics:export'] });
    await page.goto(origin + '/admin/analytics');
    await page.getByRole('button', { name: '导出当前明细' }).click();
    await page.getByText('导出已受理', { exact: true }).waitFor();
    assert(submitted);
    assert.equal(new URL(page.url()).pathname, '/admin/analytics');
  } finally { await page.close(); }
}

async function verifyResponsiveWorkspace(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 2400, height: 900 } });
  page.setDefaultTimeout(12000);
  const role = { id: 'wide-role', code: 'training-content-publisher-wide-code', name: '培训资源发布员', status: 'ACTIVE',
    system: false, permissionCodes: ['resource:course:publish'] };
  const admin = { ...user, displayName: '一个较长的账号显示名称', permissionCodes: ['workspace:admin', 'system:roles'],
    globalPermissionCodes: ['system:roles'] };
  const content = page.locator('.eltd-content');
  const sidebar = page.locator('.eltd-sidebar');
  try {
    await mockApi(page, (path, _request, send) => {
      if (path === '/api/v1/system/roles') return send(pageData([role]));
      if (path === '/api/v1/system/permissions') return send([{ code: 'resource:course:publish', name: '发布与下架课程版本' }]);
    }, undefined, admin);
    await page.goto(origin + '/admin/organization');
    await page.getByText(role.name, { exact: true }).waitFor();
    const wide = await content.boundingBox();
    assert(wide.width > 2000, '大屏内容应使用侧栏以外的可用宽度');
    await page.setViewportSize({ width: 1280, height: 800 });
    const normal = await content.boundingBox();
    assert(normal.width < wide.width && normal.width >= 1000);
    await page.getByRole('button', { name: '收起侧栏' }).click();
    assert((await sidebar.boundingBox()).width < 90);
    assert((await content.boundingBox()).width > normal.width);
    await page.getByRole('button', { name: '展开侧栏' }).click();
    assert((await sidebar.boundingBox()).width >= 180);

    for (const width of [768, 375, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await sidebar.waitFor({ state: 'hidden' });
      assert.equal(Math.round((await content.boundingBox()).width), width);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    }
    const table = page.locator('.eltd-content .ant-table-content');
    assert(await table.evaluate((element) => element.scrollWidth > element.clientWidth));
    await page.getByRole('button', { name: '打开业务导航' }).click();
    const drawer = page.getByRole('dialog', { name: '业务导航' });
    await drawer.getByRole('link', { name: '组织人员' }).click();
    await drawer.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '个人中心' }).waitFor();
  } finally { await page.close(); }
}

async function run() {
  await new Promise((done, reject) => server.once('error', reject).listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ headless: true, executablePath: process.env.ELTD_CHROMIUM_PATH || undefined });
  try {
    await verify(browser, origin, '/learning', '/api/v1/me/training-plans',
      (closed) => ({ ...pageData([]), ...times(closed), nextTask: closed ? null : {
        id: 't23-next-read', title: '先读入职资料', type: 'READ', planId: 't23-plan',
        planName: '入职培训', dueAt: iso(cutoff), dueSoon: true,
      } }),
      async (page) => {
        const task = page.getByRole('link', { name: '先读入职资料' });
        await expectVisible(page, task);
        assert.equal(await task.getAttribute('href'), '/learning/tasks/t23-next-read');
        await expectVisible(page, page.getByText('24 小时内截止'));
      },
      async (page) => {
        await expectVisible(page, page.getByText('当前暂无可操作任务'));
        await expectVisible(page, page.getByRole('link', { name: '先读入职资料' }), false);
      });
    await verify(browser, origin, '/learning/tasks/t23-read', '/api/v1/me/learning-tasks/t23-read',
      (closed) => ({ id: 't23-read', type: 'READ', planId: 't23-plan', title: '边界阅读', displayStatus: 'IN_PROGRESS',
        status: 'IN_PROGRESS', revision: 2, completedCount: 0, totalCount: 1, allowedCommands: closed ? [] : ['COMPLETE'],
        resource: { title: '阅读材料', content: '截止后仍可读取', files: [] }, practice: null, ...times(closed) }),
      async (page) => { await expectVisible(page, page.getByRole('button', { name: '确认阅读完成' })); },
      async (page) => {
        await expectVisible(page, page.getByText('截止后仍可读取'));
        await expectVisible(page, page.getByRole('button', { name: '确认阅读完成' }), false);
      });
    await verify(browser, origin, '/admin/reviews/t23-evidence', '/api/v1/submissions/t23-evidence', submission,
      async (page) => {
        const approve = page.getByRole('button', { name: /^通\s*过$/ });
        await expectVisible(page, approve);
        await approve.dispatchEvent('click');
        await expectVisible(page, page.getByRole('dialog'));
      },
      async (page) => {
        await expectVisible(page, page.getByText('审核已截止，待归档'));
        await expectVisible(page, page.getByText(evidence));
        assert.equal(await page.getByRole('button', { name: /^通\s*过$/ }).isVisible(), false);
        assert.equal(await page.getByRole('dialog').isVisible(), false, '到期应收起已打开的审核确认框');
      });
    await verify(browser, origin, '/admin/reviews', '/api/v1/reviews',
      (closed) => pageData(closed ? [] : [{ ...times(false), submissionId: 't23-evidence', taskTitle: '边界实践',
        employeeName: '验收员工', submittedAt: iso(now - 1000), group: 'PENDING' }]),
      async (page) => { await expectVisible(page, page.getByRole('link', { name: '边界实践' })); },
      async (page) => { await expectVisible(page, page.getByRole('link', { name: '边界实践' }), false); });
    await verifyReviewNavigation(browser, origin);
    await verifyReviewSingleConfirmation(browser, origin);
    await verifyWorkbenchScopeNavigation(browser, origin);
    await verifyEmployeeProfileNavigation(browser, origin);
    await verifyMentorRouteRecovery(browser, origin);
    await verifyMentorReplacementConflict(browser, origin);
    await verifyTemplateHistoryNavigation(browser, origin);
    await verifyTemplateEditorMigration(browser, origin);
    await verifyTemplateConflictBetweenWindows(browser, origin);
    await verifyScopedWorkspaces(browser, origin);
    await verifyCourseToolbarAndConfirmation(browser, origin);
    await verifyCourseVersionMigration(browser, origin);
    await verifyCourseDraftResponseAfterLeaving(browser, origin);
    await verifyPlanRoutePermissions(browser, origin);
    await verifyQuickPlanMigration(browser, origin);
    await verifyEmployeeSelectionWithOutOfOrderResponses(browser, origin);
    await verifyFrozenPlanTaskEstimate(browser, origin);
    await verifyDownlistedDraftWarning(browser, origin);
    await verifyImportProgressAfterReload(browser, origin);
    await verifyEmployeeImportMigration(browser, origin);
    await verifyPersonalPasswordChange(browser, origin);
    await verifySystemRoleTypes(browser, origin);
    await verifyDirectoryHidesRejectedCache(browser, origin);
    await verifyPermissionCacheRevalidation(browser, origin);
    await verifyPublishJobsMigration(browser, origin);
    await verifyResultExportMigration(browser, origin);
    await verifyExportReceiptWithoutJobAccess(browser, origin);
    await verifyWorkspaceSessionExpiry(browser, origin);
    await verifyResponsiveWorkspace(browser, origin);
    console.log('Chromium passed: acceptance flows, permissions and responsive workspace.');
  } finally { await browser.close(); }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => server.close());
