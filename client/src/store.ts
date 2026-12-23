import { configureStore } from '@reduxjs/toolkit';
import { eltdApi } from './api';
import { eltdSession } from './api/session';
import { templatesApi } from './api/templates';
import { createTemplateEditorSaving } from './training/template-editor-saving';
import { templateEditorReducer } from './training/template-editor-state';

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
  middleware: (getDefaultMiddleware) => getDefaultMiddleware().prepend(templateSaving.middleware).concat(eltdApi.middleware),
});
