// 验证培养模板的编排、历史记录、保存发布和会话隔离。
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { test } from 'node:test';
import { configureStore } from '@reduxjs/toolkit';
import { createTemplateEditorSaving } from '../src/training/templates/model/template-editor-saving.ts';
import { editorActions as actions, selectEditor, templateEditorReducer, toDraft, validateDraft } from '../src/training/templates/model/template-editor-state.ts';

const task = (id) => ({ id, title: id, type: 'PRACTICE', instructions: '说明', acceptanceCriteria: '条件', sortOrder: 1 });
const version = () => ({ id: 'version', templateId: 'template', name: '模板', description: '', positionId: null,
  versionNo: 1, revision: 4, status: 'DRAFT', stages: [
    { id: 'stage-a', title: '阶段 A', suggestedDays: null, sortOrder: 1, tasks: [task('task-a')] },
    { id: 'stage-b', title: '阶段 B', suggestedDays: null, sortOrder: 2, tasks: [task('task-b')] },
  ] });
const session = (key = 'editor', ownerId = 'owner', initial = version()) =>
  ({ key, ownerId, authGeneration: 1, writable: true, canPublish: true, version: initial });
const field = (name, group) => actions.edited({ type: 'fields', patch: { name }, group });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function fixture(override = {}) {
  let server = version();
  const calls = [];
  const saving = createTemplateEditorSaving({
    authorized: () => true,
    read: async () => { calls.push({ type: 'GET' }); return server; },
    save: async (_dispatch, id, body) => {
      calls.push({ type: 'PUT', id, body });
      server = { ...server, ...body, revision: body.revision + 1 };
      return server;
    },
    publish: async (_dispatch, id, revision) => {
      calls.push({ type: 'POST', id, revision });
      server = { ...server, status: 'PUBLISHED', revision: revision + 1 };
      return server;
    },
    ...override,
  });
  const store = configureStore({ reducer: { templateEditor: templateEditorReducer },
    middleware: (getDefault) => getDefault().prepend(saving.middleware) });
  store.dispatch(actions.opened(session()));
  return { dispatch: store.dispatch, active: () => selectEditor(store.getState()), calls };
}

test('跨阶段移动、删除、撤销重做均保持稳定 ID，并重新生成连续顺序', () => {
  const { dispatch, active } = fixture();
  dispatch(actions.edited({ type: 'moveStage', id: 'stage-b', index: 0 }));
  dispatch(actions.edited({ type: 'moveTask', id: 'task-a', stageId: 'stage-a', targetId: 'stage-b', index: 0 }));
  assert.deepEqual(toDraft(active().present, 4).stages.map(({ id, sortOrder, tasks }) =>
    [id, sortOrder, tasks.map((entry) => [entry.id, entry.sortOrder])]), [
    ['stage-b', 1, [['task-a', 1], ['task-b', 2]]], ['stage-a', 2, []],
  ]);
  assert.equal(validateDraft(toDraft(active().present, 4))[0].id, 'stage-stage-a');
  const seq = active().editSeq;
  dispatch(actions.edited({ type: 'moveTask', id: 'task-a', stageId: 'stage-a', targetId: 'stage-b', index: 1 }));
  assert.equal(active().editSeq, seq);
  dispatch(actions.edited({ type: 'removeStage', id: 'stage-b' }));
  assert.deepEqual(active().present.tasks.ids, []);
  dispatch(actions.undo());
  assert.deepEqual(active().present.stages.entities['stage-b'].taskIds, ['task-a', 'task-b']);
  dispatch(actions.redo());
  assert.deepEqual(active().present.tasks.ids, []);
  assert.equal(active().version.revision, 4);
  dispatch(actions.closed('editor'));
});

test('连续输入合并历史，历史最多三十步，新编辑清空重做分支', () => {
  const { dispatch, active } = fixture();
  dispatch(field('A', 'name'));
  dispatch(field('AB', 'name'));
  dispatch(actions.undo());
  assert.equal(active().present.fields.name, '模板');
  dispatch(field('C'));
  assert.equal(active().future.length, 0);
  for (let index = 0; index < 32; index++) dispatch(field('名称 ' + index));
  assert.equal(active().past.length, 30);
  dispatch(actions.closed('editor'));
});

test('编辑任务时保留其他任务、阶段顺序与阶段实体的引用', () => {
  const { dispatch, active } = fixture();
  const previous = active().present;
  const { sortOrder, ...definition } = task('task-a');
  assert.equal(sortOrder, 1);
  dispatch(actions.edited({ type: 'updateTask', task: { ...definition, title: '修改标题' } }));
  assert.equal(active().present.tasks.entities['task-b'], previous.tasks.entities['task-b']);
  assert.equal(active().present.stageOrder, previous.stageOrder);
  assert.equal(active().present.stages, previous.stages);
  dispatch(actions.closed('editor'));
});

test('自动保存防抖，手动保存与排队修改共用在途请求，旧响应只更新 revision', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  const { dispatch, active } = fixture({
    save: (_dispatch, _id, body) => {
      const request = deferred();
      requests.push({ request, body });
      return request.promise;
    },
  });
  dispatch(field('A', 'name'));
  context.mock.timers.tick(400);
  dispatch(field('AB', 'name'));
  context.mock.timers.tick(799);
  await flush();
  assert.equal(requests.length, 0);
  context.mock.timers.tick(1);
  await flush();
  dispatch(field('ABC', 'name'));
  dispatch(actions.saveRequested('editor'));
  assert.equal(requests.length, 1);
  requests[0].request.resolve({ ...version(), ...requests[0].body, revision: 5 });
  await flush();
  assert.equal(active().present.fields.name, 'ABC');
  assert.equal(active().savedSeq, 2);
  assert.deepEqual(requests.map(({ body }) => [body.name, body.revision]), [['AB', 4], ['ABC', 5]]);
  requests[1].request.resolve({ ...version(), ...requests[1].body, revision: 6 });
  await flush();
  assert.equal(active().status, 'saved');
  dispatch(actions.closed('editor'));
});

test('发布等待保存并锁定编辑，随后使用最新保存版本号', async () => {
  const pending = deferred();
  const { dispatch, active, calls } = fixture({ save: () => pending.promise });
  dispatch(field('要发布'));
  dispatch(actions.saveRequested('editor'));
  await flush();
  dispatch(actions.publishRequested('editor'));
  dispatch(field('不得插队'));
  assert.equal(active().present.fields.name, '要发布');
  assert.equal(calls.length, 0);
  pending.resolve({ ...version(), name: '要发布', revision: 5 });
  await flush();
  assert.deepEqual(calls, [{ type: 'POST', id: 'version', revision: 5 }]);
  assert.equal(active().version.status, 'PUBLISHED');
  assert.equal(active().publishing, false);
  dispatch(actions.closed('editor'));
});

test('超时后先核对服务端，确认刚才的保存后使用新版本提交排队内容', async () => {
  const requests = [];
  let remote;
  const { dispatch, active } = fixture({
    read: async () => { requests.push('GET'); return remote; },
    save: async (_dispatch, _id, body) => {
      requests.push(body.revision);
      remote = { ...version(), ...body, revision: body.revision + 1 };
      if (requests.length === 1) throw { status: 'FETCH_ERROR', message: '请求超时' };
      return remote;
    },
  });
  dispatch(field('第一次'));
  dispatch(actions.saveRequested('editor'));
  await flush();
  assert.equal(active().status, 'error');
  dispatch(field('更新后'));
  dispatch(actions.saveRequested('editor'));
  await flush();
  assert.deepEqual(requests, [4, 'GET', 5]);
  assert.equal(active().status, 'saved');
  assert.equal(remote.name, '更新后');
  dispatch(actions.closed('editor'));
});

test('409 暂停后续自动及手动覆盖，明确重载才清空本地历史', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let writes = 0;
  const { dispatch, active } = fixture({
    save: async () => { writes++; throw { status: 409 }; },
    read: async () => ({ ...version(), name: '另一窗口', revision: 5 }),
  });
  dispatch(field('本地内容'));
  dispatch(actions.saveRequested('editor'));
  await flush();
  dispatch(field('继续保留'));
  dispatch(actions.saveRequested('editor'));
  context.mock.timers.tick(3000);
  await flush();
  assert.equal(active().status, 'conflict');
  assert.equal(active().present.fields.name, '继续保留');
  assert.equal(writes, 1);
  dispatch(actions.reloadRequested('editor'));
  await flush();
  assert.equal(active().version.revision, 5);
  assert.equal(active().present.fields.name, '另一窗口');
  assert.equal(active().past.length, 0);
  dispatch(actions.closed('editor'));
});

test('课程下架 409 保留业务错误；修正内容后可以手动保存', async () => {
  let writes = 0;
  const { dispatch, active } = fixture({ save: async (_dispatch, _id, body) => {
    if (++writes === 1) throw { status: 409, reason: 'STATE_CONFLICT', message: '课程版本不可用' };
    return { ...version(), ...body, revision: 5 };
  } });
  dispatch(field('原编辑'));
  dispatch(actions.saveRequested('editor'));
  await flush();
  assert.equal(active().status, 'error');
  assert.equal(active().message, '课程版本不可用');
  dispatch(field('修正后'));
  dispatch(actions.saveRequested('editor'));
  await flush();
  assert.equal(active().status, 'saved');
  assert.equal(active().present.fields.name, '修正后');
  dispatch(actions.closed('editor'));
});

test('无效草稿与权限被撤销时，防抖完成也不发送写请求', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { dispatch, active, calls } = fixture();
  dispatch(field('  '));
  dispatch(actions.publishRequested('editor'));
  context.mock.timers.tick(800);
  await flush();
  assert.equal(calls.length, 0);
  assert.equal(active().publishing, false);
  dispatch(field('已补齐模板名'));
  dispatch(actions.permissionsChanged({ key: 'editor', writable: false, canPublish: false }));
  context.mock.timers.tick(800);
  await flush();
  assert.equal(calls.length, 0);
  assert.equal(active().present.fields.name, '已补齐模板名');
  dispatch(actions.closed('editor'));
});

test('退出或切换草稿后取消定时器，已在途的旧响应不能更新新会话', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = deferred();
  let writes = 0;
  const { dispatch, active } = fixture({ save: () => { writes++; return pending.promise; } });
  dispatch(field('离页前'));
  dispatch(actions.closed('editor'));
  context.mock.timers.tick(800);
  await flush();
  assert.equal(writes, 0);
  dispatch(actions.opened(session('again')));
  dispatch(field('旧账号'));
  dispatch(actions.saveRequested('again'));
  await flush();
  dispatch(actions.closed('again'));
  dispatch(actions.opened(session('new', 'other-account', { ...version(), id: 'other-draft', name: '新账号' })));
  pending.resolve({ ...version(), name: '旧响应', revision: 5 });
  await flush();
  assert.equal(active().present.fields.name, '新账号');
  assert.equal(active().version.revision, 4);
  dispatch(actions.closed('new'));
});
