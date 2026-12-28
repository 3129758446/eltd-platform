// 提供部门和岗位的列表及维护入口。
import { useState } from 'react';
import { Button, Form, Input, Select, Space, Table } from 'antd';
import { useDepartmentTreeQuery, usePositionsQuery, useSaveDepartmentMutation, useSavePositionMutation } from '../api/organization';
import type { Department, DepartmentNode, ListQuery, Position, PositionRow } from '../api/organization';
import { FormEditor } from '../components/FormEditor';
import { ListFilters } from '../components/ListFilters';
import { QueryError } from '../components/QueryError';
import { departmentOptions } from './options';
import { confirmDeactivation, statusLabel, statusOptions } from '../utils/active-status';

export function Departments({ editable }: { editable: boolean }) {
  const { data, isFetching, error } = useDepartmentTreeQuery(undefined, { refetchOnMountOrArgChange: true });
  const [save] = useSaveDepartmentMutation();
  const [editing, setEditing] = useState<Department | 'create'>();
  const current = editing === 'create' ? undefined : editing;
  const options = departmentOptions(data ?? []).filter(({ value }) => value !== current?.id);
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {editable && <Button type="primary" onClick={() => setEditing('create')}>新增部门</Button>}
    <QueryError error={error} />
    <Table<DepartmentNode> rowKey="id" dataSource={data} loading={isFetching} pagination={false}
      columns={[
        { title: '部门', dataIndex: 'name' },
        { title: '在职人数（含下级）', dataIndex: 'activeEmployeeCount', render: (count: number | null) => count ?? '—' },
        { title: '状态', dataIndex: 'status', render: statusLabel },
        ...(editable ? [{ title: '操作', render: (_: unknown, row: DepartmentNode) => (
          <Button type="link" onClick={() => setEditing(row)}>编辑</Button>
        ) }] : []),
      ]} />
    {editing && <FormEditor<Department> title={current ? '编辑部门' : '新增部门'} initial={current ?? {}}
      close={() => setEditing(undefined)}
      confirm={({ status }) => confirmDeactivation(current?.status, status, '部门', '停用后，不能将员工新增到该部门或把员工调入该部门。')}
      save={({ name, parentId, status }) => save({ id: current?.id, name, parentId: parentId ?? null, status }).unwrap()}>
      <Form.Item name="name" label="部门名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      <Form.Item name="parentId" label="上级部门">
        <Select allowClear showSearch optionFilterProp="label" options={options} placeholder="留空为顶级部门" />
      </Form.Item>
      {current && <Form.Item name="status" label="状态"><Select options={statusOptions} /></Form.Item>}
    </FormEditor>}
  </Space>;
}

export function Positions({ editable }: { editable: boolean }) {
  const [query, setQuery] = useState<ListQuery>({ page: 1, pageSize: 20 });
  const { currentData, isFetching, error } = usePositionsQuery(query, { refetchOnMountOrArgChange: true });
  const [save] = useSavePositionMutation();
  const [editing, setEditing] = useState<Position | 'create'>();
  const current = editing === 'create' ? undefined : editing;

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <div className="eltd-list-toolbar" role="group" aria-label="列表筛选与操作">
      <ListFilters statusOptions={statusOptions} onChange={(filter) => setQuery((old) => ({ ...old, ...filter, page: 1 }))} />
      {editable && <Button className="eltd-list-action" type="primary" onClick={() => setEditing('create')}>新增岗位</Button>}
    </div>
    <QueryError error={error} />
    <Table<PositionRow> rowKey="id" dataSource={currentData?.items} loading={isFetching}
      pagination={{ current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })) }}
      columns={[
        { title: '编码', dataIndex: 'code' }, { title: '岗位', dataIndex: 'name' },
        { title: '在职人数', dataIndex: 'activeEmployeeCount', render: (count: number | null) => count ?? '—' },
        { title: '状态', dataIndex: 'status', render: statusLabel },
        ...(editable ? [{ title: '操作', render: (_: unknown, row: Position) => (
          <Button type="link" onClick={() => setEditing(row)}>编辑</Button>
        ) }] : []),
      ]} />
    {editing && <FormEditor<Position> title={current ? '编辑岗位' : '新增岗位'} initial={current ?? {}}
      confirm={({ status }) => confirmDeactivation(current?.status, status, '岗位', '停用后，不能再为员工选择该岗位。')}
      close={() => setEditing(undefined)} save={(value) => save({ ...value, id: current?.id }).unwrap()}>
      <Form.Item name="code" label="岗位编码" rules={[{ required: true, whitespace: true }]}>
        <Input maxLength={64} disabled={Boolean(current)} />
      </Form.Item>
      <Form.Item name="name" label="岗位名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      {current && <Form.Item name="status" label="状态"><Select options={statusOptions} /></Form.Item>}
    </FormEditor>}
  </Space>;
}
