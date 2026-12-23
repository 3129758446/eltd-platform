import { useState } from 'react';
import { Button, Form, Input, Select, Space, Table } from 'antd';
import { Link } from 'react-router-dom';
import {
  useBindEmployeeMutation, useDepartmentTreeQuery, useEmployeesQuery, usePositionOptionsQuery,
  useSaveEmployeeMutation, useSystemUsersQuery,
} from '../api/organization';
import type { Employee, EmployeeQuery } from '../api/organization';
import { Editor, ListFilters, QueryError } from './fields';
import { confirmDeactivation, departmentOptions, statusLabel, statusOptions } from './options';

function AccountBinding({ employee, close }: { employee: Employee; close: () => void }) {
  const [save] = useBindEmployeeMutation();
  const [keyword, setKeyword] = useState('');
  const { currentData, isFetching, error } = useSystemUsersQuery({ keyword: keyword.trim() || undefined, status: 'ACTIVE' });
  const options = (currentData?.items ?? []).map((user) => ({ value: user.id, label: `${user.displayName}（${user.username}）` }));
  if (employee.userId && !options.some(({ value }) => value === employee.userId)) {
    options.unshift({ value: employee.userId, label: '当前绑定账号' });
  }
  return <Editor<{ userId?: string }> title={`绑定账号 · ${employee.displayName}`}
    initial={{ userId: employee.userId ?? undefined }} close={close}
    confirm={({ userId }) => employee.userId && userId !== employee.userId ? {
      title: userId ? '替换员工绑定账号？' : '解绑员工账号？',
      description: `更新后，原账号将无法以「${employee.displayName}」的身份访问学习记录。`,
      okText: userId ? '确认替换' : '确认解绑',
    } : undefined}
    save={({ userId }) => save({ id: employee.id, userId: userId ?? null }).unwrap()}>
    <QueryError error={error} />
    <Form.Item name="userId" label="账号">
      <Select showSearch filterOption={false} onSearch={setKeyword} allowClear loading={isFetching}
        placeholder="按名称或用户名搜索，清空后保存即可解绑" options={options} />
    </Form.Item>
  </Editor>;
}

export function Employees({ editable, canBind, canReadProfile }: { editable: boolean; canBind: boolean; canReadProfile: boolean }) {
  const [query, setQuery] = useState<EmployeeQuery>({ page: 1, pageSize: 20 });
  const { currentData, isFetching, error } = useEmployeesQuery(query);
  const { data: tree, error: treeError } = useDepartmentTreeQuery();
  const { data: positions, error: positionError } = usePositionOptionsQuery();
  const [save] = useSaveEmployeeMutation();
  const [editing, setEditing] = useState<Employee | 'create'>();
  const [binding, setBinding] = useState<Employee>();
  const current = editing === 'create' ? undefined : editing;
  const departments = departmentOptions(tree ?? []);
  const positionOptions = (positions ?? []).map((position) => ({
    value: position.id, label: position.name, disabled: position.status === 'INACTIVE',
  }));
  const patch = (filter: Partial<EmployeeQuery>) => setQuery((old) => ({ ...old, ...filter, page: 1 }));

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <div className="eltd-list-toolbar" role="group" aria-label="列表筛选与操作">
      <ListFilters onChange={patch} />
      <Select placeholder="部门" allowClear showSearch optionFilterProp="label" style={{ width: 200 }}
        options={departments.map(({ value, label }) => ({ value, label }))} onChange={(deptId) => patch({ deptId })} />
      <Select placeholder="岗位" allowClear showSearch optionFilterProp="label" style={{ width: 160 }}
        options={positionOptions.map(({ value, label }) => ({ value, label }))} onChange={(positionId) => patch({ positionId })} />
      <Select placeholder="排序" allowClear style={{ width: 130 }} onChange={(sort) => patch({ sort })}
        options={[{ value: 'employeeNo', label: '工号' }, { value: 'displayName', label: '姓名' }, { value: 'createdAt', label: '创建时间' }]} />
      {editable && <Button className="eltd-list-action" type="primary" onClick={() => setEditing('create')}>新增员工</Button>}
    </div>
    <QueryError error={error ?? treeError ?? positionError} />
    <Table<Employee> rowKey="id" dataSource={currentData?.items} loading={isFetching}
      pagination={{ current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })) }}
      columns={[
        { title: '工号', dataIndex: 'employeeNo' }, { title: '姓名', dataIndex: 'displayName' },
        { title: '部门', dataIndex: 'deptId', render: (id: string) => departments.find(({ value }) => value === id)?.label ?? '—' },
        { title: '岗位', dataIndex: 'positionId', render: (id: string) => positionOptions.find(({ value }) => value === id)?.label ?? '—' },
        { title: '状态', dataIndex: 'status', render: statusLabel },
        { title: '账号', dataIndex: 'userId', render: (id: string | null) => id ? '已绑定' : '未绑定' },
        ...(editable || canBind || canReadProfile ? [{ title: '操作', render: (_: unknown, row: Employee) => <Space>
          {editable && <Button type="link" onClick={() => setEditing(row)}>编辑</Button>}
          {canBind && <Button type="link" onClick={() => setBinding(row)}>绑定账号</Button>}
          {canReadProfile && <Link to={'/admin/organization/employees/' + row.id + '/training-profile'}>培训档案</Link>}
        </Space> }] : []),
      ]} />
    {editing && <Editor<Employee> title={current ? '编辑员工' : '新增员工'} initial={current ?? {}}
      confirm={({ status }) => confirmDeactivation(current?.status, status, '员工', '该员工将从新培训的选人名单中排除，绑定的账号也将无法登录。')}
      close={() => setEditing(undefined)} save={(value) => save({ ...value, id: current?.id }).unwrap()}>
      <Form.Item name="employeeNo" label="工号" rules={[{ required: true, whitespace: true }]}>
        <Input maxLength={64} disabled={Boolean(current)} />
      </Form.Item>
      <Form.Item name="displayName" label="姓名" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      <Form.Item name="deptId" label="部门" rules={[{ required: true }]}>
        <Select showSearch optionFilterProp="label" options={departments} />
      </Form.Item>
      <Form.Item name="positionId" label="岗位" rules={[{ required: true }]}>
        <Select showSearch optionFilterProp="label" options={positionOptions} />
      </Form.Item>
      {current && <Form.Item name="status" label="状态"><Select options={statusOptions} /></Form.Item>}
    </Editor>}
    {binding && <AccountBinding employee={binding} close={() => setBinding(undefined)} />}
  </Space>;
}
