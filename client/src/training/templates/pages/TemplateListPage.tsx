// 维护培养模板列表的筛选、分页及草稿创建入口。
import { Button, Form, Input, Modal, Pagination, Select, Space, Table } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useActivePageNavigation } from '@/hooks/useActivePageNavigation';
import { useCreateTemplateMutation, useTemplatePositionOptionsQuery, useTemplatesQuery } from '@/api/templates';
import type { TemplateFields } from '@/api/templates';
import { QueryError } from '@/components/QueryError';
import { root, versionPath } from '../model/template-paths';

export default function TemplateList({ edit }: { edit: boolean }) {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [positionId, setPositionId] = useState<string>();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<TemplateFields>();
  const query = useTemplatesQuery({ page, keyword: keyword || undefined, positionId }, { refetchOnMountOrArgChange: true });
  const positions = useTemplatePositionOptionsQuery();
  const [create, state] = useCreateTemplateMutation();
  const navigate = useActivePageNavigation();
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
    <QueryError error={query.error} />
    <QueryError error={positions.error} />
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
      <QueryError error={state.error} />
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
