// 展示员工和角色，根据服务端授权显示培训档案入口。
import { Input, Space, Table, Button, Form, Select, Popconfirm, Tag } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useDepartmentTreeQuery, useDeleteEmployeeMutation, useEmployeesQuery, usePositionOptionsQuery, useSaveEmployeeMutation } from '../../api/organization';
import type { Employee, EmployeeQuery, EmployeeRow } from '../../api/organization';
import { FormEditor } from '../../components/FormEditor';
import { ListFilters } from '../../components/ListFilters';
import { QueryError } from '../../components/QueryError';
import { confirmDeactivation, statusLabel, statusOptions } from '../../utils/active-status';
import { departmentOptions } from '../model/department-options';
import { RoleGrantsDialog } from './RoleGrantsDialog';

export function EmployeeTab({ editable, canDelete, canGrant, currentUserId }: {
  editable: boolean; canDelete: boolean; canGrant: boolean; currentUserId?: string;
}) {
  const [query, setQuery] = useState<EmployeeQuery>({ page: 1, pageSize: 20 });
  const { currentData: cachedPage, isFetching, error } = useEmployeesQuery(query);
  const currentData = error ? undefined : cachedPage;
  const { data: tree, error: treeError } = useDepartmentTreeQuery();
  const { data: positions, error: positionError } = usePositionOptionsQuery();
  const [save] = useSaveEmployeeMutation();
  const [remove, removing] = useDeleteEmployeeMutation();
  const [editing, setEditing] = useState<Employee | 'create'>();
  const [granting, setGranting] = useState<{ userId: string; displayName: string }>();
  const current = editing === 'create' ? undefined : editing;
  const departments = departmentOptions(treeError ? [] : tree ?? []);
  const positionOptions = (positionError ? [] : positions ?? []).map((position) => ({
    value: position.id, label: position.name, disabled: position.status === 'INACTIVE',
  }));
  const patch = (filter: Partial<EmployeeQuery>) => setQuery((old) => ({ ...old, ...filter, page: 1 }));

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <div className="eltd-list-toolbar" role="group" aria-label="列表筛选与操作">
      <ListFilters statusOptions={statusOptions} onChange={patch} />
      <Select placeholder="部门" allowClear showSearch optionFilterProp="label" style={{ width: 200 }}
        options={departments.map(({ value, label }) => ({ value, label }))} onChange={(deptId) => patch({ deptId })} />
      <Select placeholder="岗位" allowClear showSearch optionFilterProp="label" style={{ width: 160 }}
        options={positionOptions.map(({ value, label }) => ({ value, label }))} onChange={(positionId) => patch({ positionId })} />
      <Select placeholder="排序" allowClear style={{ width: 130 }} onChange={(sort) => patch({ sort })}
        options={[{ value: 'employeeNo', label: '工号' }, { value: 'displayName', label: '姓名' }, { value: 'createdAt', label: '创建时间' }]} />
      {editable && <Button className="eltd-list-action" type="primary" onClick={() => setEditing('create')}>新增员工</Button>}
    </div>
    <QueryError error={error ?? treeError ?? positionError ?? removing.error} />
    <Table<EmployeeRow> rowKey="id" dataSource={currentData?.items} loading={isFetching}
      pagination={{ current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })) }}
      columns={[
        { title: '工号', dataIndex: 'employeeNo' }, { title: '姓名', dataIndex: 'displayName' },
        { title: '部门', dataIndex: 'deptId', render: (id: string) => departments.find(({ value }) => value === id)?.label ?? '—' },
        { title: '岗位', dataIndex: 'positionId', render: (id: string) => positionOptions.find(({ value }) => value === id)?.label ?? '—' },
        { title: '当前角色', render: (_, { roles }) => <Space wrap size={[4, 4]}>
          {roles?.length ? roles.map(({ code, name }) => <Tag key={code}>{name}</Tag>) : <Tag>员工</Tag>}
        </Space> },
        { title: '状态', dataIndex: 'status', render: statusLabel },
        ...(editable || canDelete || canGrant || currentData?.items.some((row) => row.canReadTrainingProfile) ? [{
          title: '操作', render: (_: unknown, row: EmployeeRow) => <Space wrap>
          {editable && <Button type="link" onClick={() => setEditing(row)}>编辑</Button>}
          {canGrant && row.userId && row.userId !== currentUserId &&
            <Button type="link" onClick={() => setGranting({ userId: row.userId!, displayName: row.displayName })}>角色授权</Button>}
          {row.canReadTrainingProfile && <Link to={'/admin/organization/employees/' + row.id + '/training-profile'}>培训档案</Link>}
          {canDelete && row.userId !== currentUserId && <Popconfirm
            title={`删除员工「${row.displayName}」？`} description="删除后员工无法登录。有培训或导出记录的员工请停用。"
            okText="确认删除" cancelText="取消" okButtonProps={{ danger: true }}
            onConfirm={async () => {
              const result = await remove(row.id);
              const page = query.page ?? 1;
              if (result.data && currentData?.items.length === 1 && page > 1) {
                setQuery((old) => old === query ? { ...old, page: page - 1 } : old);
              }
            }}>
            <Button type="link" danger disabled={removing.isLoading}>删除</Button>
          </Popconfirm>}
        </Space> }] : []),
      ]} />
    {!error && editable && editing && <FormEditor<Employee> title={current ? '编辑员工' : '新增员工'} initial={current ?? {}}
      confirm={({ status }) => confirmDeactivation(current?.status, status, '员工', '该员工将从新培训的选人名单中排除，也无法再使用工号登录。')}
      close={() => setEditing(undefined)} save={(value) => save({ ...value, id: current?.id }).unwrap()}>
      <Form.Item name="employeeNo" label="工号" extra={current ? undefined : '初始密码与工号相同。'}
        rules={[{ required: true, whitespace: true }]}>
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
    </FormEditor>}
    {!error && canGrant && granting && <RoleGrantsDialog {...granting} close={() => setGranting(undefined)} />}
  </Space>;
}
