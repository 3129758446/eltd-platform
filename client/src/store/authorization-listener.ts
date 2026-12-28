// 监听权限版本变化和接口拒绝，清理失效的 RTK Query 数据。
import { createListenerMiddleware, isRejectedWithValue } from '@reduxjs/toolkit';
import { eltdApi } from '../api';
import { eltdSession } from '../api/session';
import type { CurrentUser } from '../api/session';
import type { AppDispatch, RootState } from './index';

export const authorization = createListenerMiddleware();

const listen = authorization.startListening.withTypes<RootState, AppDispatch>();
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
