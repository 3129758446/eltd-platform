import { Alert, Button, Card, Form, Input, InputNumber, Modal, Pagination, Popconfirm, Select, Space, Spin, Table, Typography } from 'antd';
import { useContext, useEffect, useState } from 'react';
import { Link, Route, Routes, useBlocker, useNavigate, useParams } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../api';
import {
  useCopyTemplateVersionMutation, useCreateTemplateMutation, useLazyTemplateVersionQuery, usePublishTemplateMutation,
  useSaveTemplateDraftMutation, useTemplateCourseOptionsQuery, useTemplatePositionOptionsQuery, useTemplatesQuery, useTemplateVersionsQuery,
} from '../api/templates';
import type { TaskDefinition, TemplateFields, TemplateStage, TemplateVersion } from '../api/templates';
import { WorkspaceDraftContext } from '../workspace-draft';

const root = '/admin/templates';
const versionPath = (id: string) => root + '/version/' + id;
const uuid = () => crypto.randomUUID();

function RequestError({ error }: { error: unknown }) {
  if (!error) return null;
  const message = typeof error === 'object' && 'message' in error ? String(error.message) : '请求失败，请重试';
  return <Alert showIcon type="error" title={message} />;
}

function TemplateList({ edit }: { edit: boolean }) {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [positionId, setPositionId] = useState<string>();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<TemplateFields>();
  const query = useTemplatesQuery({ page, keyword: keyword || undefined, positionId }, { refetchOnMountOrArgChange: true });
  const positions = useTemplatePositionOptionsQuery();
  const [create, state] = useCreateTemplateMutation();
  const navigate = useNavigate();
  const close = () => { setOpen(false); form.resetFields(); state.reset(); };
  const options = positions.error ? [] : positions.data?.map((p) => ({ value: p.id, label: p.name }));
  const activeOptions = positions.error ? [] : positions.data?.filter((p) => p.status === 'ACTIVE')
    .map((p) => ({ value: p.id, label: p.name }));
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space>
      <Input.Search aria-label="搜索模板名称" placeholder="模板名称" onSearch={(value) => { setKeyword(value); setPage(1); }} />
      <Select aria-label="筛选岗位" placeholder="筛选岗位" allowClear options={options} value={positionId}
        loading={positions.isFetching} disabled={Boolean(positions.error)}
        onChange={(value) => { setPositionId(value); setPage(1); }} />
      {edit && <Button onClick={() => setOpen(true)} type="primary">新建模板</Button>}
    </Space>
    <RequestError error={query.error} />
    <RequestError error={positions.error} />
    <Table rowKey="id" loading={query.isFetching} dataSource={query.error ? [] : query.currentData?.items} pagination={false}
      columns={[
        { title: '模板', render: (_, item) => <Link to={root + '/' + item.id}>{item.name}</Link> },
        { title: '岗位', render: (_, item) => positions.data?.find((p) => p.id === item.positionId)?.name
          ?? item.positionId ?? '通用' },
        { title: '新计划引用', render: (_, item) => item.usableForNewPlan ? '可用'
          : item.unavailableResourceVersionIds.length ? '存在不可用的课程版本' : '不可用' },
      ]} />
    <Pagination current={page} total={query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    <Modal title="新建培养模板" open={open} onCancel={close} onOk={form.submit} confirmLoading={state.isLoading}
      closable={!state.isLoading} mask={{ closable: !state.isLoading }} cancelButtonProps={{ disabled: state.isLoading }}>
      <RequestError error={state.error} />
      <Form form={form} layout="vertical" preserve={false} onFinish={async (values) => {
        const result = await create({ ...values, positionId: values.positionId ?? null, description: values.description ?? '' });
        if (result.data) { close(); navigate(versionPath(result.data.versionId)); }
      }}>
        <Form.Item name="name" label="模板名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="positionId" label="适用岗位"><Select allowClear options={activeOptions}
          loading={positions.isFetching} disabled={Boolean(positions.error)} /></Form.Item>
        <Form.Item name="description" label="说明"><Input.TextArea maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  </Space>;
}

function History() {
  const { id = '' } = useParams();
  const [page, setPage] = useState(1);
  const query = useTemplateVersionsQuery({ id, page }, { refetchOnMountOrArgChange: true });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Link to={root}>全部模板</Link>
    <RequestError error={query.error} />
    <Table rowKey="id" loading={query.isFetching} dataSource={query.error ? [] : query.currentData?.items} pagination={false}
      columns={[
        { title: '版本', render: (_, version) => <Link to={versionPath(version.id)}>v{version.versionNo} {version.name}</Link> },
        { title: '状态', render: (_, version) => version.status === 'DRAFT' ? '草稿' : '已发布' },
      ]} />
    <Pagination current={page} total={query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}

const newRead = (id: string = uuid(), title = ''): TaskDefinition => ({ id, title, type: 'READ', courseVersionId: '', sortOrder: 1 });
const newStage = (): TemplateStage => ({ id: uuid(), title: '', sortOrder: 1, suggestedDays: null, tasks: [newRead()] });

function move<T>(items: T[], from: number, offset: number) {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(from + offset, 0, item);
  return next;
}

function Ordering({ index, count, label, onMove, onRemove }: {
  index: number; count: number; label: string; onMove: (offset: number) => void; onRemove: () => void;
}) {
  return <Space>
    <Button aria-label={label + '上移'} disabled={index === 0} onClick={() => onMove(-1)}>上移</Button>
    <Button aria-label={label + '下移'} disabled={index >= count - 1} onClick={() => onMove(1)}>下移</Button>
    <Button aria-label={'移除' + label} danger onClick={onRemove}>移除</Button>
  </Space>;
}

function CoursePicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [keyword, setKeyword] = useState('');
  const query = useTemplateCourseOptionsQuery(keyword);
  const options = query.error ? [] : query.currentData?.items.map((course) => ({
    value: course.id, label: course.title + ' v' + course.versionNo,
  })) ?? [];
  if (value && !options.some((option) => option.value === value)) options.push({ value, label: value });
  return <Select aria-label="阅读课程版本" showSearch={{ filterOption: false, onSearch: setKeyword }} loading={query.isFetching}
    value={value || undefined} placeholder="搜索已发布课程版本" options={options} onChange={onChange} />;
}

function VersionEditor({ serverVersion, queryError, checking, edit, publish, reload }: {
  serverVersion: TemplateVersion; queryError: unknown; checking: boolean;
  edit: boolean; publish: boolean; reload: () => Promise<TemplateVersion>;
}) {
  const [draft, setDraft] = useState<TemplateVersion>();
  const [confirmed, setConfirmed] = useState<TemplateVersion>();
  const [savedRevision, setSavedRevision] = useState<number>();
  const [reloadError, setReloadError] = useState<unknown>();
  const [reloading, setReloading] = useState(false);
  const [save, saving] = useSaveTemplateDraftMutation();
  const [publishVersion, publishing] = usePublishTemplateMutation();
  const [copy, copying] = useCopyTemplateVersionMutation();
  const navigate = useNavigate();
  const positions = useTemplatePositionOptionsQuery();
  const workspace = useContext(WorkspaceDraftContext);
  const latest = confirmed && confirmed.revision > serverVersion.revision ? confirmed : serverVersion;
  const version = draft ?? latest;
  const dirty = draft !== undefined;
  const conflict = dirty && draft.revision !== latest.revision;
  const writable = version.status === 'DRAFT' && edit && !conflict;
  const busy = checking || saving.isLoading || publishing.isLoading || copying.isLoading || reloading;
  const commandsDisabled = busy || Boolean(queryError);
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    Boolean(workspace?.isDirty() ?? dirty) && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => () => workspace?.setDirty(false), [workspace]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const change = (patch: Partial<TemplateVersion>) => {
    setDraft((previous) => ({ ...(previous ?? latest), ...patch }));
    setSavedRevision(undefined);
    workspace?.setDirty(true);
  };
  const accept = (data: TemplateVersion) => {
    setConfirmed(data);
    setDraft(undefined);
    workspace?.setDirty(false);
  };
  const refreshOnConflict = async (failure: unknown) => {
    if (typeof failure !== 'object' || !failure || !('status' in failure) || failure.status !== 409) return;
    try { await reload(); }
    catch (error) { setReloadError(error); }
  };
  const updateStage = (index: number, patch: Partial<TemplateStage>) =>
    change({ stages: version.stages.map((stage, i) => i === index ? { ...stage, ...patch } : stage) });
  const taskCount = version.stages.reduce((count, stage) => count + stage.tasks.length, 0);
  const error = saving.error ?? publishing.error ?? copying.error ?? reloadError;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Link to={root + '/' + version.templateId}>版本历史</Link>
    <Typography.Title level={3}>{version.name} · v{version.versionNo} · {version.status === 'DRAFT' ? '草稿' : '已发布'}</Typography.Title>
    <RequestError error={error} />
    <RequestError error={queryError} />
    <RequestError error={positions.error} />
    {conflict && <Alert type="warning" showIcon title="服务器版本已更新，未保存的修改仍保留"
      description="可查看当前修改，确认后再加载最新版本。" />}
    {savedRevision === latest.revision && <Alert type="success" showIcon title="草稿已保存" />}
    <Form layout="vertical" disabled={!writable || commandsDisabled}>
      <Form.Item label="模板名称"><Input aria-label="模板名称" value={version.name} maxLength={120} onChange={(e) => change({ name: e.target.value })} /></Form.Item>
      <Form.Item label="适用岗位"><Select aria-label="适用岗位" value={version.positionId ?? undefined} allowClear
        loading={positions.isFetching} disabled={!writable || commandsDisabled || Boolean(positions.error)}
        options={positions.error ? [] : positions.data?.map((p) => ({ value: p.id, label: p.name, disabled: p.status !== 'ACTIVE' }))}
        onChange={(positionId) => change({ positionId: positionId ?? null })} /></Form.Item>
      <Form.Item label="说明"><Input.TextArea value={version.description} maxLength={1000} onChange={(e) => change({ description: e.target.value })} /></Form.Item>
      <Space orientation="vertical" style={{ width: '100%' }}>
        {version.stages.map((stage, index) => <Card key={stage.id} title={'阶段 ' + (index + 1)}
          extra={writable && <Ordering label={'阶段 ' + (index + 1)} index={index} count={version.stages.length}
            onMove={(offset) => change({ stages: move(version.stages, index, offset) })}
            onRemove={() => change({ stages: version.stages.filter((item) => item.id !== stage.id) })} />}>
          <Form.Item label="阶段标题"><Input aria-label="阶段标题" maxLength={120} value={stage.title}
            onChange={(e) => updateStage(index, { title: e.target.value })} /></Form.Item>
          <Form.Item label="建议天数"><InputNumber aria-label="建议天数" min={1} max={365} precision={0} value={stage.suggestedDays}
            onChange={(suggestedDays) => updateStage(index, { suggestedDays })} /></Form.Item>
          {stage.tasks.map((task, taskIndex) => {
            const updateTask = (value: TaskDefinition) => updateStage(index, {
              tasks: stage.tasks.map((item) => item.id === task.id ? value : item),
            });
            return <Card key={task.id} size="small" title={'任务 ' + (taskIndex + 1)}
              extra={writable && <Ordering label={'任务 ' + (taskIndex + 1)} index={taskIndex} count={stage.tasks.length}
                onMove={(offset) => updateStage(index, { tasks: move(stage.tasks, taskIndex, offset) })}
                onRemove={() => updateStage(index, { tasks: stage.tasks.filter((item) => item.id !== task.id) })} />}>
              <Form.Item label="任务标题"><Input aria-label="任务标题" maxLength={120} value={task.title}
                onChange={(e) => updateTask({ ...task, title: e.target.value })} /></Form.Item>
              <Form.Item label="任务类型"><Select aria-label="任务类型" value={task.type}
                options={[{ value: 'READ', label: '阅读' }, { value: 'PRACTICE', label: '实践' }]}
                onChange={(type) => updateTask(type === 'READ' ? newRead(task.id, task.title)
                  : { id: task.id, title: task.title, sortOrder: task.sortOrder, type, instructions: '', acceptanceCriteria: '' })} /></Form.Item>
              {task.type === 'READ' ? <Form.Item label="课程版本">{writable
                ? <CoursePicker value={task.courseVersionId} onChange={(courseVersionId) => updateTask({ ...task, courseVersionId })} />
                : <Typography.Text>{task.courseVersionId}</Typography.Text>}</Form.Item> : <>
                <Form.Item label="实践说明"><Input.TextArea aria-label="实践说明" maxLength={5000} value={task.instructions}
                  onChange={(e) => updateTask({ ...task, instructions: e.target.value })} /></Form.Item>
                <Form.Item label="验收条件"><Input.TextArea aria-label="验收条件" maxLength={5000} value={task.acceptanceCriteria}
                  onChange={(e) => updateTask({ ...task, acceptanceCriteria: e.target.value })} /></Form.Item>
              </>}
            </Card>;
          })}
          {writable && <Button disabled={taskCount >= 100} onClick={() => updateStage(index, { tasks: [...stage.tasks, newRead()] })}>添加任务</Button>}
        </Card>)}
        {writable && <Button disabled={version.stages.length >= 10 || taskCount >= 100}
          onClick={() => change({ stages: [...version.stages, newStage()] })}>添加阶段</Button>}
      </Space>
    </Form>
    <Space>
      {writable && <Button type="primary" loading={saving.isLoading} disabled={commandsDisabled || !dirty} onClick={async () => {
        setSavedRevision(undefined);
        setReloadError(undefined);
        const { id, revision, name, positionId, description, stages } = version;
        const result = await save({ id, draft: { revision, name, positionId, description, stages: stages.map((stage, index) => ({
          ...stage, sortOrder: index + 1, tasks: stage.tasks.map((task, taskIndex) => ({ ...task, sortOrder: taskIndex + 1 })),
        })) } });
        if (result.data) { accept(result.data); setSavedRevision(result.data.revision); }
        else await refreshOnConflict(result.error);
      }}>保存草稿</Button>}
      {version.status === 'DRAFT' && publish && <Popconfirm title="发布后此版本将只读，确认发布？" onConfirm={async () => {
        const result = await publishVersion({ id: version.id, revision: version.revision });
        if (result.data) { accept(result.data); setSavedRevision(undefined); }
        else await refreshOnConflict(result.error);
      }}><Button disabled={dirty || commandsDisabled || !version.stages.length} loading={publishing.isLoading}>发布模板</Button></Popconfirm>}
      {version.status === 'PUBLISHED' && edit && <Button loading={copying.isLoading} disabled={commandsDisabled} onClick={async () => {
        const result = await copy({ templateId: version.templateId, sourceVersionId: version.id });
        if (result.data) navigate(versionPath(result.data.versionId));
      }}>复制为新草稿</Button>}
      {version.status === 'DRAFT' && <Popconfirm title="重新加载会放弃当前修改，确认继续？" onConfirm={async () => {
        setReloading(true);
        setReloadError(undefined);
        try { accept(await reload()); saving.reset(); publishing.reset(); setSavedRevision(undefined); }
        catch (error) { setReloadError(error); }
        finally { setReloading(false); }
      }}><Button disabled={busy}>加载最新版本</Button></Popconfirm>}
    </Space>
    <Modal open={blocker.state === 'blocked'} title="放弃未保存的模板修改？"
      onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()} />
  </Space>;
}

function VersionDetails({ id, edit, publish }: { id: string; edit: boolean; publish: boolean }) {
  const [load, query] = useLazyTemplateVersionQuery();
  const [initial, setInitial] = useState<TemplateVersion>();
  const reload = () => load(id).unwrap();
  useEffect(() => {
    let active = true;
    void load(id).unwrap().then((data) => {
      if (active) setInitial(data);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [id, load]);

  const error = query.error;
  const inaccessible = error && 'status' in error && [401, 403, 404].includes(Number(error.status));
  if (inaccessible) return <RequestError error={error} />;
  if (!initial) {
    if (!error || query.isFetching) return <Spin />;
    return <Space orientation="vertical">
      <RequestError error={error} />
      <Button onClick={() => { void reload().then(setInitial).catch(() => undefined); }}>重试</Button>
    </Space>;
  }
  return <VersionEditor serverVersion={query.currentData ?? initial} queryError={error} checking={query.isFetching}
    edit={edit} publish={publish} reload={reload} />;
}

function Version({ edit, publish }: { edit: boolean; publish: boolean }) {
  const { id = '' } = useParams();
  return <VersionDetails key={id} id={id} edit={edit} publish={publish} />;
}

export default function Templates() {
  const { data: user } = useGetCurrentUserQuery();
  if (!user?.globalPermissionCodes.includes('training:template:read')) return <Alert type="warning" title="没有查看模板的权限" />;
  const edit = user.globalPermissionCodes.includes('training:template:manage');
  const publish = user.globalPermissionCodes.includes('training:template:publish');
  return <Routes>
    <Route index element={<TemplateList edit={edit} />} />
    <Route path=":id" element={<History />} />
    <Route path="version/:id" element={<Version edit={edit} publish={publish} />} />
  </Routes>;
}
