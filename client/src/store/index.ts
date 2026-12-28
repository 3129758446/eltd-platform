// 装配 Redux Store、模板保存中间件与授权缓存监听。
import { configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { eltdApi } from '../api';
import { eltdSession } from '../api/session';
import { templatesApi } from '../api/templates';
import { createTemplateEditorSaving } from '../training/templates/model/template-editor-saving';
import { templateEditorReducer } from '../training/templates/model/template-editor-state';
import { authorization } from './authorization-listener';

// 保存前核对会话代次与草稿归属，防止切换账号后发送旧草稿。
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

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

setupListeners(store.dispatch);
