// 装配全局 Redux Store、模板保存中间件与权限缓存监听。
import { configureStore, createListenerMiddleware, isRejectedWithValue } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { eltdApi } from './api';
import { eltdSession } from './api/session';
import { templatesApi } from './api/templates';
import { createTemplateEditorSaving } from './training/templates/model/template-editor-saving';
import { templateEditorReducer } from './training/templates/model/template-editor-state';
import type { CurrentUser } from './api/session';

const authorization = createListenerMiddleware();

const templateSaving = createTemplateEditorSaving({
  authorized: ({ ownerId, authGeneration }) => eltdSession.getGeneration() === authGeneration &&
    !eltdSession.accountChanged() && (!eltdSession.expectedAccount() || eltdSession.expectedAccount() === ownerId),
  read: (dispatch, id) => dispatch(templatesApi.endpoints.templateVersion.initiate(id,
    { subscribe: false, forceRefetch: true })).unwrap(),
  save: (dispatch, id, draft) => dispatch(templatesApi.endpoints.saveTemplateDraft.initiate({ id, draft }, { track: false })).unwrap(),
  publish: (dispatch, id, revision) =>
    dispatch(templatesApi.endpoints.publishTemplate.initiate({ id, revision }, { track: false })).unwrap(),
});

export const store = configureStore({
  reducer: { [eltdApi.reducerPath]: eltdApi.reducer, templateEditor: templateEditorReducer },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware().prepend(authorization.middleware, templateSaving.middleware).concat(eltdApi.middleware),
});

type RootState = ReturnType<typeof store.getState>;
const listen = authorization.startListening.withTypes<RootState, typeof store.dispatch>();
const currentUser = eltdApi.endpoints.getCurrentUser;
const selectUser = currentUser.select();
// 权限版本包含部门范围和账号关系。只比较权限码无法识别同一权限下的数据范围变化。
const permissionVersion = (user: CurrentUser) => user.authorizationVersion ?? JSON.stringify(
  [user.id, user.employeeId, user.roleCodes, user.permissionCodes, user.globalPermissionCodes],
);

listen({
  matcher: currentUser.matchFulfilled,
  effect(action, { getOriginalState, dispatch }) {
    const previous = selectUser(getOriginalState()).data;
    if (previous && permissionVersion(previous) !== permissionVersion(action.payload)) {
      // 保留新身份，清空按上一组授权获得的所有查询结果。
      dispatch(eltdApi.util.resetApiState());
      void dispatch(eltdApi.util.upsertQueryData('getCurrentUser', undefined, action.payload));
    }
  },
});

listen({
  matcher: isRejectedWithValue,
  async effect(action, { getState, dispatch }) {
    if (action.type !== 'eltdApi/executeQuery/rejected' && action.type !== 'eltdApi/executeMutation/rejected') return;
    const error = action.payload;
    if (!error || typeof error !== 'object' || !('status' in error) || error.status !== 403) return;
    const { endpointName, queryCacheKey } = action.meta.arg as { endpointName: string; queryCacheKey?: string };
    if (endpointName === 'getCurrentUser') return;
    const state = getState();
    const previous = selectUser(state).data;
    if (!previous) return;
    const generation = eltdSession.getGeneration();
    const result = await dispatch(currentUser.initiate(undefined, { subscribe: false, forceRefetch: true }));
    if (eltdSession.getGeneration() !== generation || !result.data || permissionVersion(previous) !== permissionVersion(result.data)) return;
    // 即便账户级授权未变，资源关系变化也可能让曾经读取的数据失效。
    // 只有被拒绝的查询仍保留旧响应时才清缓存，避免对持续 403 的接口重复清理。
    if (queryCacheKey && getState().eltdApi.queries[queryCacheKey]?.data !== undefined) {
      dispatch(eltdApi.util.resetApiState());
      void dispatch(eltdApi.util.upsertQueryData('getCurrentUser', undefined, result.data));
    }
  },
});

setupListeners(store.dispatch);
