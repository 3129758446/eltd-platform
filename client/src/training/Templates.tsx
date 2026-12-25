import { Alert, Button, Form, Input, Modal, Pagination, Select, Space, Spin, Table } from 'antd';
import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { BackButton } from '../app/BackButton';
import { useGetCurrentUserQuery } from '../api';
import {
  useCreateTemplateMutation, useLazyTemplateVersionQuery,
  useTemplatePositionOptionsQuery, useTemplatesQuery, useTemplateVersionsQuery,
} from '../api/templates';
import type { TemplateFields, TemplateVersion } from '../api/templates';
import { TemplateEditor } from './TemplateEditor';

const root = '/admin/templates';
const versionPath = (id: string) => root + '/version/' + id;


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
    <BackButton to={root} label="返回模板列表" />
    <RequestError error={query.error} />
    <Table rowKey="id" loading={query.isFetching} dataSource={query.error ? [] : query.currentData?.items} pagination={false}
      columns={[
        { title: '版本', render: (_, version) => <Link to={versionPath(version.id)}>v{version.versionNo} {version.name}</Link> },
        { title: '状态', render: (_, version) => version.status === 'DRAFT' ? '草稿' : '已发布' },
      ]} />
    <Pagination current={page} total={query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}

function VersionDetails({ id, ownerId, edit, publish }: { id: string; ownerId: string; edit: boolean; publish: boolean }) {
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
  if (initial) return <TemplateEditor initial={initial} ownerId={ownerId} edit={edit} publish={publish} historyPath={root + '/' + initial.templateId} />;
  if (!error || query.isFetching) return <Spin />;
  return <Space orientation="vertical">
    <RequestError error={error} />
    <Button onClick={() => { void reload().then(setInitial).catch(() => undefined); }}>重试</Button>
  </Space>;
}

function Version({ ownerId, edit, publish }: { ownerId: string; edit: boolean; publish: boolean }) {
  const { id = '' } = useParams();
  return <VersionDetails key={ownerId + ':' + id} id={id} ownerId={ownerId} edit={edit} publish={publish} />;
}

export default function Templates() {
  const { data: user } = useGetCurrentUserQuery();
  if (!user?.permissionCodes.includes('training:template:read')) return <Alert type="warning" title="没有查看模板的权限" />;
  const readResources = user.permissionCodes.includes('resource:read');
  const edit = readResources && user.globalPermissionCodes.includes('training:template:manage');
  const publish = readResources && user.globalPermissionCodes.includes('training:template:publish');
  return <Routes>
    <Route index element={<TemplateList edit={edit} />} />
    <Route path=":id" element={<History />} />
    <Route path="version/:id" element={<Version ownerId={user.id} edit={edit} publish={publish} />} />
  </Routes>;
}
