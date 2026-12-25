import { BackButton } from '../app/BackButton';
import { timeLabel } from '../date-time';
import { useContext, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, InputNumber, Modal, Popconfirm, Space, Spin, Table, Typography } from 'antd';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import {
  useCategoryOptionsQuery, useCourseQuery, useLazyCourseVersionQuery, useCourseVersionsQuery,
  useChangeCoursePublicationMutation, useCreateCourseVersionMutation, useSaveCourseDraftMutation,
} from '../api/resources';
import type { CourseDraft, CourseVersion, VersionSummary } from '../api/resources';
import { Editor, QueryError } from '../organization/fields';
import { WorkspaceDraftContext } from '../workspace-draft';
import { CourseAttachments } from './CourseAttachments';

const coursesPath = '/admin/resources/courses';
const versionPath = (id: string) => `${coursesPath}/${id}/versions`;
const statusLabels: Record<VersionSummary['status'], string> = { DRAFT: '草稿', PUBLISHED: '已发布', UNPUBLISHED: '已下架' };
type DraftFields = Pick<CourseDraft, 'title' | 'summary' | 'content' | 'estimatedMinutes'>;

export function CourseVersionList({ editable }: { editable: boolean }) {
  const { courseId = '' } = useParams();
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20 });
  const course = useCourseQuery(courseId);
  const versions = useCourseVersionsQuery({ courseId, ...pagination });
  const categories = useCategoryOptionsQuery(undefined, { skip: !editable });
  const [create, creating] = useCreateCourseVersionMutation();
  const navigate = useNavigate();
  const category = categories.data?.find(({ id }) => id === course.currentData?.categoryId);
  const canCreate = editable && course.currentData?.status === 'ACTIVE' && category?.status === 'ACTIVE';
  const newDraft = async (sourceVersionId?: string) => {
    const result = await create({ courseId, sourceVersionId });
    if (result.data) navigate(`${versionPath(courseId)}/${result.data.id}`);
  };

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <BackButton to={coursesPath} label="返回课程列表" />
    <Typography.Title level={3}>{course.currentData?.title ?? '课程版本'}</Typography.Title>
    <QueryError error={course.error ?? versions.error ?? categories.error ?? creating.error} />
    {editable && course.currentData && <Button type="primary" disabled={!canCreate} loading={creating.isLoading}
      onClick={() => void newDraft()}>新建草稿</Button>}
    {editable && course.currentData && category && !canCreate &&
      <Alert type="info" title="新建草稿需要在用课程及在用分类" />}
    <Table<VersionSummary> rowKey="id" dataSource={versions.currentData?.items} loading={versions.isFetching}
      pagination={{
        current: pagination.page, pageSize: pagination.pageSize, total: versions.currentData?.total,
        onChange: (page, pageSize) => setPagination({ page, pageSize }),
      }}
      columns={[
        { title: '版本号', dataIndex: 'versionNo', render: (number: number) => `v${number}` },
        { title: '版本标题', dataIndex: 'title' },
        { title: '状态', dataIndex: 'status', render: (status: VersionSummary['status']) => statusLabels[status] },
        { title: '操作', render: (_, row) => <Space>
          <Link to={`${versionPath(courseId)}/${row.id}`}>{editable && row.status === 'DRAFT' ? '编辑草稿' : '查看版本'}</Link>
          {canCreate && <Button type="link" disabled={creating.isLoading} onClick={() => void newDraft(row.id)}>复制为草稿</Button>}
        </Space> },
      ]} />
  </Space>;
}

function Markdown({ content }: { content: string }) {
  return <Card title="正文预览">
    {content ? <ReactMarkdown skipHtml>{content}</ReactMarkdown> : <Typography.Text type="secondary">暂无正文</Typography.Text>}
  </Card>;
}

function DraftEditor({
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

  const reset = (fresh: CourseVersion) => {
    form.setFieldsValue({ title: fresh.title, summary: fresh.summary, content: fresh.content, estimatedMinutes: fresh.estimatedMinutes });
    setRevision(fresh.revision);
    setFileIds(fresh.fileIds);
    markDirty(false);
  };
  const submit = async (values: DraftFields) => {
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
      disabled={saving.isLoading || reloading || publishing.isLoading || publishing.isSuccess || attachmentBusy}
      onValuesChange={() => { markDirty(true); setSaved(false); }}>
      <Form.Item label="版本标题" name="title" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      <Form.Item label="简介" name="summary"><Input.TextArea maxLength={1000} rows={3} /></Form.Item>
      <Form.Item label="预计学习时长（分钟）" name="estimatedMinutes" rules={[{ required: true, type: 'integer', min: 0, max: 1440 }]}>
        <InputNumber min={0} max={1440} precision={0} />
      </Form.Item>
      <Form.Item label="Markdown 正文" name="content"><Input.TextArea maxLength={200000} autoSize={{ minRows: 8, maxRows: 24 }} /></Form.Item>
      <Space wrap>
        <Button type="primary" htmlType="submit" loading={saving.isLoading} disabled={Boolean(conflict)}>保存草稿</Button>
        {conflict && <Popconfirm title="加载最新草稿会替换当前表单内容" onConfirm={loadLatest}>
          <Button loading={reloading}>重新加载草稿</Button>
        </Popconfirm>}
        {publisher && <Popconfirm title="发布此版本" description="发布后正文和附件将只读，后续修订可复制为新草稿。"
          onConfirm={async () => { await publish({ action: 'publish', id: version.id, courseId: version.courseId, revision }); }}
          disabled={!eligible || dirty || !preview.trim() || Boolean(conflict)}>
          <Button disabled={!eligible || dirty || !preview.trim() || Boolean(conflict) || publishing.isSuccess}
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

export function CourseVersionPage({ editable, publisher }: { editable: boolean; publisher: boolean }) {
  const { courseId = '', versionId = '' } = useParams();
  return <CourseVersionDetail key={versionId} courseId={courseId} versionId={versionId} editable={editable} publisher={publisher} />;
}

function PublishedVersion({ version, publisher, eligible, reload }: {
  version: CourseVersion; publisher: boolean; eligible: boolean; reload: () => Promise<CourseVersion>;
}) {
  const [change, changing] = useChangeCoursePublicationMutation();
  const [editing, setEditing] = useState<number>();
  const [reloadError, setReloadError] = useState<unknown>();
  const refresh = async () => {
    try {
      await reload();
      setReloadError(undefined);
    } catch (error) {
      setReloadError(error);
    }
  };
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {publisher && version.status === 'DRAFT' && <Popconfirm title="发布此版本？"
      description="发布后正文和附件将只读。" onConfirm={async () => {
        const result = await change({ action: 'publish', id: version.id, courseId: version.courseId, revision: version.revision });
        if (!result.error) await refresh();
      }}>
      <Button type="primary" loading={changing.isLoading} disabled={!eligible || !version.content.trim()}>发布版本</Button>
    </Popconfirm>}
    {version.status === 'DRAFT' && <QueryError error={changing.error} />}
    {version.publishedAt && <Typography.Text>发布时间 {timeLabel(version.publishedAt)}</Typography.Text>}
    {version.unpublishedAt && <Typography.Text>下架时间 {timeLabel(version.unpublishedAt)}</Typography.Text>}
    {publisher && version.status === 'PUBLISHED' && <Space wrap>
      <Button danger disabled={changing.isSuccess} onClick={() => setEditing(version.revision)}>下架版本</Button>
      {changing.error && <Button onClick={() => void refresh()}>刷新版本</Button>}
    </Space>}
    {changing.isSuccess && <Alert type="success" title="版本已下架" />}
    <QueryError error={reloadError} />
    {publisher && editing !== undefined && version.status === 'PUBLISHED' &&
      <Editor<{ reason: string }> title="下架版本" initial={{}} close={() => setEditing(undefined)}
        action={{ text: '确认下架', danger: true }}
        save={({ reason }) => change({
          action: 'unpublish', id: version.id, courseId: version.courseId, revision: editing, reason,
        }).unwrap()}>
        <Alert type="info" title="下架后此版本将停止用于新的培训引用，并保留历史正文。" />
        <Form.Item name="reason" label="下架理由" rules={[{ required: true, whitespace: true }]}>
          <Input.TextArea maxLength={500} rows={3} />
        </Form.Item>
      </Editor>}
    <Typography.Paragraph>{version.summary}</Typography.Paragraph>
    <Typography.Text>预计 {version.estimatedMinutes} 分钟</Typography.Text>
    <CourseAttachments identifiers={version.fileIds} />
    <Markdown content={version.content} />
  </Space>;
}

function CourseVersionDetail({ courseId, versionId, editable, publisher }: {
  courseId: string; versionId: string; editable: boolean; publisher: boolean;
}) {
  const [load, { currentData, error }] = useLazyCourseVersionQuery();
  const [authorized, setAuthorized] = useState(false);
  useEffect(() => {
    let active = true;
    void load(versionId).then((result) => {
      if (active && result.isSuccess) setAuthorized(true);
    });
    return () => { active = false; };
  }, [load, versionId]);

  const version = authorized ? currentData : undefined;
  const checkEligibility = publisher && version?.status === 'DRAFT';
  const { currentData: course } = useCourseQuery(courseId, { skip: !checkEligibility });
  const { currentData: categories } = useCategoryOptionsQuery(undefined, { skip: !checkEligibility });
  const eligible = course?.status === 'ACTIVE' && categories?.some(({ id, status }) => id === course.categoryId && status === 'ACTIVE');
  const unavailable = error && 'status' in error && [401, 403, 404].includes(Number(error.status));
  const cannotReadDraft = version?.status === 'DRAFT' && !editable && !publisher;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <BackButton to={versionPath(courseId)} label="返回版本列表" />
    {!authorized && !error && <Spin />}
    {error && <QueryError error={error} />}
    {!unavailable && cannotReadDraft && <Alert type="warning" title="没有查看此草稿的权限" />}
    {!unavailable && !cannotReadDraft && version && (version.courseId !== courseId ? <Alert type="warning" title="该版本不属于此课程" /> : <>
      <Typography.Title level={3}>{version.title} · v{version.versionNo}</Typography.Title>
      <Typography.Text>{statusLabels[version.status]}</Typography.Text>
      {editable && version.status === 'DRAFT'
        ? <DraftEditor key={version.id} version={version} reload={() => load(versionId).unwrap()} publisher={publisher} eligible={Boolean(eligible)} />
        : <PublishedVersion key={version.id} version={version} publisher={publisher} eligible={Boolean(eligible)}
          reload={() => load(versionId).unwrap()} />}
    </>)}
  </Space>;
}
