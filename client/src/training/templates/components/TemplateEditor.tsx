// 协调模板编辑会话、保存发布、复制草稿和离页保护。
import { Alert, Button, Modal, Space, Spin, Popconfirm, Tag, Typography } from 'antd';
import { useEffect, useState, useContext, useLayoutEffect } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { Link, useBlocker } from 'react-router-dom';
import { useActivePageNavigation } from '@/hooks/useActivePageNavigation';
import { eltdSession } from '@/api/session';
import { useCopyTemplateVersionMutation, useImportTemplateDraftMutation } from '@/api/templates';
import type { TemplateVersion } from '@/api/templates';
import { BackButton } from '@/app/BackButton';
import { QueryError } from '@/components/QueryError';
import { WorkspaceDraftContext } from '@/app/workspace-draft';
import { editorActions as actions, selectDraft, selectEditor, selectWritable, validateDraft } from '../model/template-editor-state';
import type { EditorRoot } from '../model/template-editor-state';
import { EditorFields } from './TemplateEditorFields';
import { Preview } from './TemplatePreview';

const saveLabels = { idle: '已加载服务器草稿', dirty: '有未保存修改', saving: '正在保存', saved: '草稿已保存',
  error: '保存失败', conflict: '版本冲突，自动保存已暂停' };

// 会话绑定账号、登录代次与版本。离开时由保存中间件停止该会话后续写入。
export function TemplateEditor({ initial, ownerId, edit, publish, historyPath }: {
  initial: TemplateVersion; ownerId: string; edit: boolean; publish: boolean; historyPath: string;
}) {
  const [session] = useState(() => ({ key: crypto.randomUUID(), ownerId, authGeneration: eltdSession.getGeneration(),
    writable: edit, canPublish: publish, version: initial }));
  const { key } = session;
  const [preview, setPreview] = useState<{ forPublish: boolean }>();
  const [importedId, setImportedId] = useState<string>();
  const state = useSelector(selectEditor);
  const writable = useSelector(selectWritable);
  const store = useStore<EditorRoot>();
  const dispatch = useDispatch();
  const navigate = useActivePageNavigation();
  const workspace = useContext(WorkspaceDraftContext);
  const [copy, copying] = useCopyTemplateVersionMutation();
  const [importDraft, importing] = useImportTemplateDraftMutation();
  const version = state?.key === key ? state.version : undefined;
  const dirty = state?.key === key && state.editSeq !== state.savedSeq;
  const blocking = dirty || Boolean(state?.key === key && state.publishing);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const active = selectEditor(store.getState());
    return active?.key === key && (active.editSeq !== active.savedSeq || active.publishing) &&
      currentLocation.pathname !== nextLocation.pathname;
  });

  useEffect(() => {
    dispatch(actions.opened(session));
    return () => { dispatch(actions.closed(key)); };
  }, [dispatch, key, session]);
  useEffect(() => {
    dispatch(actions.permissionsChanged({ key, writable: edit, canPublish: publish }));
  }, [dispatch, key, edit, publish]);
  useLayoutEffect(() => {
    workspace?.setDirty(blocking);
    return () => { workspace?.setDirty(false); };
  }, [workspace, blocking]);
  useEffect(() => {
    if (!blocking) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [blocking]);

  if (!state || !version) return <Spin />;
  const isDraft = version.status === 'DRAFT';
  const conflict = state.status === 'conflict';
  const saveNow = (forPublish: boolean) => {
    const draft = selectDraft(store.getState());
    if (!draft || validateDraft(draft, forPublish).length) {
      setPreview({ forPublish });
      return;
    }
    dispatch(forPublish ? actions.publishRequested(key) : actions.saveRequested(key));
  };

  function downloadDraft() {
    const draft = selectDraft(store.getState());
    if (!draft) return;
    const { name, description, positionId, stages } = draft;
    const content = { name, description, positionId, stages };
    const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = '培养模板草稿.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <BackButton to={historyPath} label="返回版本历史" />
    <Typography.Title level={3}>{state.present.fields.name} · v{version.versionNo} · {isDraft ? '草稿' : '已发布'}</Typography.Title>
    {isDraft && <Space wrap>
      <Tag role="status">{state.publishing ? '等待保存并发布' : state.reloading ? '正在加载最新版本' : saveLabels[state.status]}</Tag>
      <Typography.Text type="secondary">版本号 {version.revision}</Typography.Text>
    </Space>}
    {state.message && <Alert type={conflict ? 'warning' : 'error'} title={state.message} showIcon />}
    <QueryError error={copying.error} />
    <QueryError error={importing.error} />
    {importedId && <Alert type="success" title="已创建独立草稿"
      action={<Link to={'/admin/templates/version/' + importedId}>查看副本</Link>} />}
    <Space wrap>
      {isDraft && edit && <>
        <Button disabled={!writable || !state.past.length} onClick={() => dispatch(actions.undo())}>撤销</Button>
        <Button disabled={!writable || !state.future.length} onClick={() => dispatch(actions.redo())}>重做</Button>
        <Button type="primary" disabled={!writable || !dirty || conflict} onClick={() => saveNow(false)}>
          {state.status === 'error' ? '重试保存' : '保存草稿'}
        </Button>
      </>}
      <Button onClick={() => setPreview({ forPublish: isDraft })}>校验并预览</Button>
      {isDraft && publish && <Popconfirm title="保存当前修改并发布模板？" onConfirm={() => saveNow(true)}>
        <Button disabled={state.publishing || state.reloading || conflict || dirty && state.status === 'error'}>发布模板</Button>
      </Popconfirm>}
      {isDraft && <Popconfirm title="重新加载会放弃当前修改，确认继续？" onConfirm={() => dispatch(actions.reloadRequested(key))}>
        <Button disabled={state.status === 'saving' || state.publishing || state.reloading}>加载最新版本</Button>
      </Popconfirm>}
      {conflict && dirty && <>
        {edit && <Button loading={importing.isLoading} onClick={async () => {
          const draft = selectDraft(store.getState());
          if (!draft || validateDraft(draft).length) { setPreview({ forPublish: false }); return; }
          const { name, positionId, description, stages } = draft;
          const result = await importDraft({ name, positionId, description, stages });
          if (result.data && selectEditor(store.getState())?.key === key) setImportedId(result.data.versionId);
        }}>复制当前内容为新草稿</Button>}
        <Button onClick={downloadDraft}>下载当前草稿</Button>
      </>}
      {!isDraft && edit && <Button loading={copying.isLoading} onClick={async () => {
        const result = await copy({ templateId: version.templateId, sourceVersionId: version.id });
        if (result.data) navigate('/admin/templates/version/' + result.data.versionId);
      }}>复制为新草稿</Button>}
    </Space>
    <EditorFields />
    {preview && <Preview forPublish={preview.forPublish} close={() => setPreview(undefined)} />}
    <Modal open={blocker.state === 'blocked'} title="放弃未保存的模板修改？"
      okButtonProps={{ disabled: state.publishing }} onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()} />
  </Space>;
}
