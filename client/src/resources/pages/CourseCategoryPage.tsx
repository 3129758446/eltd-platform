// 管理课程分类的查询、维护和启停。
import { PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Form, Input, Select, Space, Table, message } from 'antd';
import { useState } from 'react';
import { useGetCurrentUserQuery } from '../../api';
import type { ListQuery, Status } from '../../api/organization';
import { useCourseCategoriesQuery, useSaveCourseCategoryMutation } from '../../api/resources';
import type { CourseCategory } from '../../api/resources';
import { FormEditor } from '../../components/FormEditor';
import { ListFilters } from '../../components/ListFilters';
import { QueryError } from '../../components/QueryError';
import { StatusTag } from '../../components/StatusTag';
import { confirmDeactivation, statusOptions } from '../../utils/active-status';

function CategoryTable({ editable }: { editable: boolean }) {
  const [query, setQuery] = useState<ListQuery>({ page: 1, pageSize: 20 });
  const { currentData: cachedPage, isFetching, error } = useCourseCategoriesQuery(query);
  const currentData = error ? undefined : cachedPage;
  const [save] = useSaveCourseCategoryMutation();
  const [messages, messageContext] = message.useMessage();
  const [editing, setEditing] = useState<CourseCategory | 'create'>();
  const current = editing === 'create' ? undefined : editing;

  const submit = async ({ name, status }: { name: string; status?: Status }) => {
    const trimmed = name.trim();
    if (!current) {
      const created = await save({ name: trimmed }).unwrap();
      setQuery((old) => ({ ...old, page: 1 }));
      void messages.success(`已新增「${created.name}」`);
      return;
    }
    const changes: { name?: string; status?: Status } = {};
    if (trimmed !== current.name) changes.name = trimmed;
    if (status && status !== current.status) changes.status = status;
    if (!Object.keys(changes).length) return;
    await save({ id: current.id, ...changes }).unwrap();
    if (query.status || query.keyword) setQuery((old) => ({ ...old, page: 1 }));
  };

  return <Space orientation="vertical" style={{ width: '100%' }}>
    {messageContext}
    <div className="eltd-list-toolbar" role="group" aria-label="课程分类筛选与操作">
      <ListFilters statusOptions={statusOptions} onChange={(filter) => setQuery((old) => ({ ...old, ...filter, page: 1 }))} />
      {editable && <Button className="eltd-list-action" icon={<PlusOutlined aria-hidden="true" />} type="primary" onClick={() => setEditing('create')}>新增分类</Button>}
    </div>
    <QueryError error={error} />
    <Table<CourseCategory> className="eltd-list-table" rowKey="id" dataSource={currentData?.items} loading={isFetching}
      pagination={{
        current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })),
      }}
      columns={[
        { title: '分类名称', dataIndex: 'name' },
        { title: '状态', dataIndex: 'status', render: (status: Status) => <StatusTag status={status} /> },
        ...(editable ? [{ title: '操作', render: (_: unknown, row: CourseCategory) => (
          <Button type="link" onClick={() => setEditing(row)}>编辑</Button>
        ) }] : []),
      ]}
    />
    {!error && editable && editing && <FormEditor<{ name: string; status?: Status }> title={current ? '编辑分类' : '新增分类'}
      initial={current ?? {}} close={() => setEditing(undefined)} save={submit}
      confirm={({ status }) => confirmDeactivation(current?.status, status, `「${current?.name}」`, '停用后，新增或调整课程时将无法选择该分类。')}>
      <Form.Item name="name" label="分类名称" rules={[{ required: true, whitespace: true }]}>
        <Input maxLength={120} />
      </Form.Item>
      {current && <Form.Item name="status" label="状态"><Select options={statusOptions} /></Form.Item>}
    </FormEditor>}
  </Space>;
}

export default function CourseCategories() {
  const { data: user } = useGetCurrentUserQuery();
  if (!user?.permissionCodes.includes('resource:read')) {
    return <Alert type="warning" showIcon title="没有培训资源查看权限" />;
  }
  return <CategoryTable editable={user.globalPermissionCodes?.includes('resource:category:manage') ?? false} />;
}
