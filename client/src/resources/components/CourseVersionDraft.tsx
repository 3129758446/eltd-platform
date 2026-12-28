// 维护课程版本草稿、附件与发布确认，保护未保存内容。
import { Alert, Button, Form, Input, Space, InputNumber, Modal, Popconfirm, Typography } from 'antd';
import { useState, useContext, useEffect } from 'react';
import { useBlocker } from 'react-router-dom';
import { useChangeCoursePublicationMutation, useSaveCourseDraftMutation } from '../../api/resources';
import type { CourseDraft, CourseVersion } from '../../api/resources';
import { QueryError } from '../../components/QueryError';
import { WorkspaceDraftContext } from '../../app/workspace-draft';
import { CourseAttachments } from './CourseAttachments';
import { Markdown } from './CourseMarkdown';

type DraftFields = Pick<CourseDraft, 'title' | 'summary' | 'content' | 'estimatedMinutes'>;

export function DraftEditor({
  version, reload, publisher, eligible,
}: { version: CourseVersion; reload: () => Promise<CourseVersion>; publisher: boolean; eligible: boolean }) {
  const [form] = Form.useForm<DraftFields>();
  const [save, saving] = useSaveCourseDraftMutation();
  const [publish, publishing] = useChangeCoursePublicationMutation();
  const [revision, setRevision] = useState(version.revision);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [fileIds, setFileIds] = useState(version.fileIds);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const workspaceDraft = useContext(WorkspaceDraftContext);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<unknown>();
  const preview = Form.useWatch('content', form) ?? version.content;
  const error = saving.error ?? publishing.error;
  const conflict = error && 'reason' in error && error.reason === 'VERSION_CONFLICT';
  // Ant Design 按钮的显式 disabled 会覆盖表单级设置，写入入口统一检查编辑状态。
  const editorBusy = saving.isLoading || reloading || publishing.isLoading || publishing.isSuccess || attachmentBusy;
  const canPublish = eligible && !editorBusy && !dirty && Boolean(preview.trim()) && !conflict;
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    (workspaceDraft?.isDirty() ?? dirty) && currentLocation.pathname !== nextLocation.pathname);

  useEffect(() => () => workspaceDraft?.setDirty(false), [workspaceDraft]);

  const markDirty = (value: boolean) => {
    workspaceDraft?.setDirty(value);
    setDirty(value);
  };

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  // 保存或重载时一起更新表单内容、修订号和附件 ID。
  const reset = (fresh: CourseVersion) => {
    form.setFieldsValue({ title: fresh.title, summary: fresh.summary, content: fresh.content, estimatedMinutes: fresh.estimatedMinutes });
    setRevision(fresh.revision);
    setFileIds(fresh.fileIds);
    markDirty(false);
  };
  const submit = async (values: DraftFields) => {
    if (editorBusy || conflict) return;
    setSaved(false);
    const result = await save({
      id: version.id, courseId: version.courseId,
      draft: { ...values, content: values.content ?? '', summary: values.summary ?? '', revision, fileIds },
    });
    if (result.data) {
      reset(result.data);
      setSaved(true);
    }
  };
  const loadLatest = async () => {
    setReloading(true);
    setReloadError(undefined);
    try {
      reset(await reload());
      saving.reset();
      publishing.reset();
      setSaved(false);
    } catch (error) {
      setReloadError(error);
    } finally {
      setReloading(false);
    }
  };

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Form<DraftFields> form={form} layout="vertical" initialValues={version} onFinish={submit}
      disabled={editorBusy}
      onValuesChange={() => { markDirty(true); setSaved(false); }}>
      <Form.Item label="版本标题" name="title" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      <Form.Item label="简介" name="summary"><Input.TextArea maxLength={1000} rows={3} /></Form.Item>
      <Form.Item label="预计学习时长（分钟）" name="estimatedMinutes" rules={[{ required: true, type: 'integer', min: 0, max: 1440 }]}>
        <InputNumber min={0} max={1440} precision={0} />
      </Form.Item>
      <Form.Item label="Markdown 正文" name="content"><Input.TextArea maxLength={200000} autoSize={{ minRows: 8, maxRows: 24 }} /></Form.Item>
      <Space wrap>
        <Button type="primary" htmlType="submit" loading={saving.isLoading} disabled={editorBusy || Boolean(conflict)}>保存草稿</Button>
        {conflict && <Popconfirm title="加载最新草稿会替换当前表单内容" onConfirm={loadLatest}>
          <Button loading={reloading}>重新加载草稿</Button>
        </Popconfirm>}
        {publisher && <Popconfirm title="发布此版本" description="发布后正文和附件将只读，后续修订可复制为新草稿。"
          onConfirm={async () => { if (canPublish) await publish({ action: 'publish', id: version.id, courseId: version.courseId, revision }); }}
          disabled={!canPublish}>
          <Button disabled={!canPublish}
            loading={publishing.isLoading}>发布版本</Button>
        </Popconfirm>}
        <Typography.Text type="secondary">{saved ? '已保存 · ' : ''}修订 {revision}</Typography.Text>
      </Space>
    </Form>
    {publisher && <Typography.Text type="secondary">发布前须保存有正文的草稿，且课程及分类均在用。</Typography.Text>}
    {publishing.isSuccess && <Alert type="success" title="版本已发布" />}
    <QueryError error={reloadError ?? error} />
    <CourseAttachments identifiers={fileIds} disabled={saving.isLoading || reloading || publishing.isLoading || publishing.isSuccess}
      onUploading={setAttachmentBusy}
      onChange={(value) => { setFileIds(value); markDirty(true); setSaved(false); }} />
    <Markdown content={preview} />
    <Modal open={blocker.state === 'blocked'} title="草稿有未保存的修改"
      okText="放弃修改并离开" cancelText="继续编辑" okButtonProps={{ danger: true }}
      onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()}>
      <Typography.Text>离开后，当前表单中未保存的内容将丢失。</Typography.Text>
    </Modal>
  </Space>;
}
