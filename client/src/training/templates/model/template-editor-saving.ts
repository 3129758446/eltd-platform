// 协调模板自动保存、冲突确认、发布与跨账号请求隔离。
import { createListenerMiddleware, isAnyOf } from '@reduxjs/toolkit';
import type { ThunkDispatch, UnknownAction } from '@reduxjs/toolkit';
import type { TemplateVersion } from '../../../api/templates';
import { canonicalVersion, editorActions as actions, selectEditor, toDraft, validateDraft } from './template-editor-state.ts';
import type { EditorRoot, EditorSession } from './template-editor-state.ts';

type Dispatch = ThunkDispatch<EditorRoot, unknown, UnknownAction>;
type Body = ReturnType<typeof toDraft>;
type DraftAttempt = { body: Body; seq: number };
type Gateway = {
  authorized: (session: EditorSession) => boolean;
  read: (dispatch: Dispatch, id: string) => Promise<TemplateVersion>;
  save: (dispatch: Dispatch, id: string, body: Body) => Promise<TemplateVersion>;
  publish: (dispatch: Dispatch, id: string, revision: number) => Promise<TemplateVersion>;
};
const isConflict = (error: unknown) => typeof error === 'object' && error !== null && 'status' in error && error.status === 409;
const isStateConflict = (error: unknown) =>
  isConflict(error) && typeof error === 'object' && error !== null && 'reason' in error && error.reason === 'STATE_CONFLICT';
const needsVerification = (error: unknown) => typeof error === 'object' && error !== null && 'status' in error &&
  (error.status === 'FETCH_ERROR' || error.status === 'INVALID_RESPONSE' || typeof error.status === 'number' && error.status >= 500);
const message = (error: unknown) => typeof error === 'object' && error !== null && 'message' in error
  ? String(error.message) : '请求失败，请重试';

// 自动保存、手动保存与发布共享保存队列，按最新已确认的服务端 revision 顺序提交。
export function createTemplateEditorSaving(gateway: Gateway, delay = 800) {
  const listener = createListenerMiddleware<EditorRoot, Dispatch>();
  type Access = { dispatch: Dispatch; getState: () => EditorRoot };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let uncertain: { key: string; attempt: DraftAttempt } | undefined;
  const flights = new Map<string, Promise<void>>();

  function stopTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function fail(api: Access, key: string, error: unknown, conflict = isConflict(error)) {
    api.dispatch(actions.failed({ key, conflict, message: conflict ? '服务器版本已更新，本地修改仍保留。' : message(error) }));
  }

  async function persist(api: Access, key: string) {
    const active = () => {
      const state = selectEditor(api.getState());
      return state?.key === key && gateway.authorized(state) ? state : null;
    };
    let state = active();
    if (!state || state.status === 'conflict' || state.reloading) return;
    // 同一账号重新打开同一个模板时，也先等待上一编辑会话的写入结束。
    const channel = state.ownerId + '/' + state.version.id;
    const existing = flights.get(channel);
    if (existing) {
      await existing;
      state = active();
      if (!state || state.status === 'error' || state.status === 'conflict' || state.reloading ||
          (!state.publishing && state.editSeq === state.savedSeq)) return;
      return persist(api, key);
    }

    const id = state.version.id;
    const saveLatest = async () => {
      let attempt: DraftAttempt | undefined;
      let publishingRevision: number | undefined;
      try {
        if (uncertain?.key === key) {
          const { body, seq } = uncertain.attempt;
          const remote = await gateway.read(api.dispatch, id);
          if (!active()) return;
          // 超时后先查服务端。只认同一份内容以及紧接的版本号。
          if (remote.status === 'DRAFT' && remote.revision === body.revision + 1 &&
              JSON.stringify(canonicalVersion(remote, body.revision)) === JSON.stringify(body)) {
            api.dispatch(actions.saved({ key, seq, version: remote }));
          } else if (remote.status !== 'DRAFT' || remote.revision !== body.revision) {
            fail(api, key, undefined, true);
            return;
          }
          uncertain = undefined;
        }
        for (let latest = active(); latest && latest.version.status === 'DRAFT'; latest = active()) {
          if (latest.editSeq === latest.savedSeq) {
            if (latest.publishing) {
              if (!latest.canPublish) { fail(api, key, new Error('没有发布模板的权限')); return; }
              publishingRevision = latest.version.revision;
              const version = await gateway.publish(api.dispatch, id, latest.version.revision);
              if (active()) api.dispatch(actions.saved({ key, seq: latest.savedSeq, version }));
            }
            return;
          }
          if (!latest.writable) { fail(api, key, new Error('没有保存模板的权限')); return; }
          const body = toDraft(latest.present, latest.version.revision);
          if (validateDraft(body, latest.publishing).length) return;
          attempt = { body, seq: latest.editSeq };
          api.dispatch(actions.saving(key));
          const version = await gateway.save(api.dispatch, id, body);
          if (!active()) return;
          api.dispatch(actions.saved({ key, seq: attempt.seq, version }));
          attempt = undefined;
        }
      } catch (error) {
        if (!active()) return;
        if (attempt && needsVerification(error)) uncertain = { key, attempt };
        if (isStateConflict(error) || publishingRevision !== undefined && needsVerification(error)) {
          try {
            const remote = await gateway.read(api.dispatch, id);
            const latest = active();
            if (!latest) return;
            // 课程下架等业务校验也会返回 409。只有服务端版本变化才进入版本冲突。
            if (publishingRevision !== undefined && remote.status === 'PUBLISHED' && remote.revision === publishingRevision + 1) {
              api.dispatch(actions.saved({ key, seq: latest.savedSeq, version: remote }));
              return;
            }
            fail(api, key, error, remote.status !== 'DRAFT' || remote.revision !== latest.version.revision);
          } catch { if (active()) fail(api, key, error, false); }
          return;
        }
        fail(api, key, error);
      }
    };
    // 先登记在途通道，再开始异步工作，手动和自动保存共用同一个入口。
    const flight = Promise.resolve().then(saveLatest);
    flights.set(channel, flight);
    try { await flight; }
    finally { if (flights.get(channel) === flight) flights.delete(channel); }
  }

  listener.startListening({
    matcher: isAnyOf(actions.opened, actions.closed),
    effect: (_action, api) => {
      if (selectEditor(api.getOriginalState())?.key === selectEditor(api.getState())?.key) return;
      stopTimer();
      uncertain = undefined;
    },
  });
  listener.startListening({
    matcher: isAnyOf(actions.edited, actions.undo, actions.redo),
    effect: (_action, api) => {
      const state = selectEditor(api.getState());
      if (!state || state.editSeq === selectEditor(api.getOriginalState())?.editSeq) return;
      stopTimer();
      if (state.status === 'error' || state.status === 'conflict' || state.status === 'saving') return;
      const save = () => { timer = undefined; void persist(api, state.key); };
      timer = setTimeout(save, delay);
    },
  });
  listener.startListening({
    matcher: isAnyOf(actions.saveRequested, actions.publishRequested),
    effect: async (action, api) => {
      const state = selectEditor(api.getState());
      if (!state || state.key !== action.payload || state.status === 'conflict' || state.reloading || state.publishing ||
          !gateway.authorized(state) || state.version.status !== 'DRAFT') return;
      const publish = actions.publishRequested.match(action);
      if (publish ? !state.canPublish || state.editSeq !== state.savedSeq && (!state.writable || state.status === 'error') : !state.writable) return;
      if (validateDraft(toDraft(state.present, state.version.revision), publish).length) return;
      stopTimer();
      if (publish) api.dispatch(actions.publishing(state.key));
      await persist(api, state.key);
    },
  });
  listener.startListening({
    actionCreator: actions.reloadRequested,
    effect: async ({ payload: key }, api) => {
      const state = selectEditor(api.getState());
      if (state?.key !== key || state.publishing || state.status === 'saving' || state.reloading || !gateway.authorized(state)) return;
      stopTimer();
      api.dispatch(actions.reloading(key));
      try {
        const version = await gateway.read(api.dispatch, state.version.id);
        if (selectEditor(api.getState())?.key === key && gateway.authorized(state)) {
          uncertain = undefined;
          api.dispatch(actions.opened({ key, ownerId: state.ownerId, authGeneration: state.authGeneration,
            writable: state.writable, canPublish: state.canPublish, version }));
        }
      } catch (error) { fail(api, key, error, state.status === 'conflict' || isConflict(error)); }
    },
  });
  return listener;
}
