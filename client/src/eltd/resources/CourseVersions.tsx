import { useContext, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, InputNumber, Modal, Popconfirm, Space, Spin, Table, Typography } from 'antd';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import {
  useCategoryOptionsQuery, useCourseQuery, useLazyCourseVersionQuery, useCourseVersionsQuery,
  useCreateCourseVersionMutation, useSaveCourseDraftMutation,
} from '../api/resources';
import type { CourseDraft, CourseVersion, VersionSummary } from '../api/resources';
import { QueryError } from '../organization/fields';
import { WorkspaceDraftContext } from '../workspace-draft';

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
    <Link to={coursesPath}>返回课程列表</Link>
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

function DraftEditor({ version, reload }: { version: CourseVersion; reload: () => Promise<CourseVersion> }) {
  const [form] = Form.useForm<DraftFields>();
  const [save, saving] = useSaveCourseDraftMutation();
  const [revision, setRevision] = useState(version.revision);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const workspaceDraft = useContext(WorkspaceDraftContext);
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<unknown>();
  const preview = Form.useWatch('content', form) ?? version.content;
  const conflict = saving.error && 'reason' in saving.error && saving.error.reason === 'VERSION_CONFLICT';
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
    markDirty(false);
  };
  const submit = async (values: DraftFields) => {
    setSaved(false);
    const result = await save({
      id: version.id, courseId: version.courseId,
      draft: { ...values, content: values.content ?? '', summary: values.summary ?? '', revision, fileIds: version.fileIds },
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
      setSaved(false);
    } catch (error) {
      setReloadError(error);
    } finally {
      setReloading(false);
    }
  };

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Form<DraftFields> form={form} layout="vertical" initialValues={version} onFinish={submit}
      disabled={saving.isLoading || reloading} onValuesChange={() => { markDirty(true); setSaved(false); }}>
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
        <Typography.Text type="secondary">{saved ? '已保存 · ' : ''}修订 {revision}</Typography.Text>
      </Space>
    </Form>
    <QueryError error={reloadError ?? saving.error} />
    <Markdown content={preview} />
    <Modal open={blocker.state === 'blocked'} title="草稿有未保存的修改"
      okText="放弃修改并离开" cancelText="继续编辑" okButtonProps={{ danger: true }}
      onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()}>
      <Typography.Text>离开后，当前表单中未保存的内容将丢失。</Typography.Text>
    </Modal>
  </Space>;
}

export function CourseVersionPage({ editable }: { editable: boolean }) {
  const { courseId = '', versionId = '' } = useParams();
  return <CourseVersionDetail key={versionId} courseId={courseId} versionId={versionId} editable={editable} />;
}

function CourseVersionDetail({ courseId, versionId, editable }: { courseId: string; versionId: string; editable: boolean }) {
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
  const unavailable = error && 'status' in error && [401, 403, 404].includes(Number(error.status));
  const cannotReadDraft = version?.status === 'DRAFT' && !editable;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Link to={versionPath(courseId)}>返回版本列表</Link>
    {!authorized && !error && <Spin />}
    {error && <QueryError error={error} />}
    {!unavailable && cannotReadDraft && <Alert type="warning" title="没有查看此草稿的权限" />}
    {!unavailable && !cannotReadDraft && version && (version.courseId !== courseId ? <Alert type="warning" title="该版本不属于此课程" /> : <>
      <Typography.Title level={3}>{version.title} · v{version.versionNo}</Typography.Title>
      <Typography.Text>{statusLabels[version.status]}</Typography.Text>
      {editable && version.status === 'DRAFT'
        ? <DraftEditor key={version.id} version={version} reload={() => load(versionId).unwrap()} />
        : <><Typography.Paragraph>{version.summary}</Typography.Paragraph>
          <Typography.Text>预计 {version.estimatedMinutes} 分钟</Typography.Text>
          <Markdown content={version.content} /></>}
    </>)}
  </Space>;
}
