// 展示部门树、部门人数和部门维护操作。
import { Input, Space, Table, Button, Form, Select } from 'antd';
import { useState } from 'react';
import { useDepartmentTreeQuery, useSaveDepartmentMutation } from '../../api/organization';
import type { Department, DepartmentNode } from '../../api/organization';
import { FormEditor } from '../../components/FormEditor';
import { QueryError } from '../../components/QueryError';
import { confirmDeactivation, statusLabel, statusOptions } from '../../utils/active-status';
import { departmentOptions } from '../model/department-options';

export function DepartmentTab({ editable }: { editable: boolean }) {
  const { data: cachedTree, isFetching, error } = useDepartmentTreeQuery(undefined, { refetchOnMountOrArgChange: true });
  // 权限复验失败时立即隐藏旧范围的缓存，授权刷新由全局监听处理。
  const data = error ? undefined : cachedTree;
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
    {!error && editable && editing && <FormEditor<Department> title={current ? '编辑部门' : '新增部门'} initial={current ?? {}}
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
