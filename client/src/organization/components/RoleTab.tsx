// 展示并维护角色定义，保护系统预置角色。
import { Alert, Input, Space, Table, Button, Form, Select } from 'antd';
import { useState } from 'react';
import { usePermissionsQuery, useRolesQuery, useSaveRoleMutation } from '@/api/organization';
import type { Role } from '@/api/organization';
import type { ListQuery } from '@/api/types';
import { FormEditor } from '@/components/FormEditor';
import { ListFilters } from '@/components/ListFilters';
import { QueryError } from '@/components/QueryError';
import { confirmDeactivation, statusLabel, statusOptions } from '@/utils/active-status';
import { isSystemRole, adminPermissions, permissionDependencies } from '../model/role-permissions';

export function RoleTab() {
  const [query, setQuery] = useState<ListQuery>({ page: 1, pageSize: 20 });
  const { currentData: cachedPage, isFetching, error } = useRolesQuery(query);
  const { currentData: cachedPermissions, isFetching: permissionsLoading, error: permissionsError } = usePermissionsQuery();
  const currentData = error ? undefined : cachedPage;
  const permissions = permissionsError ? undefined : cachedPermissions;
  const [save] = useSaveRoleMutation();
  const [editing, setEditing] = useState<Role | 'create'>();
  const current = editing === 'create' ? undefined : editing;
  const permissionNames = new Map(permissions?.map(({ code, name }) => [code, name]));
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <div className="eltd-list-toolbar" role="group" aria-label="列表筛选与操作">
      <ListFilters statusOptions={statusOptions} onChange={(filter) => setQuery((old) => ({ ...old, ...filter, page: 1 }))} />
      <Button className="eltd-list-action" type="primary" onClick={() => setEditing('create')}>新增角色</Button>
    </div>
    <QueryError error={error ?? permissionsError} />
    <Table<Role> rowKey="id" dataSource={currentData?.items} loading={isFetching}
      pagination={{ current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })) }}
      columns={[
        { title: '编码', dataIndex: 'code', width: 200 }, { title: '角色', dataIndex: 'name', width: 160 },
        { title: '类型', width: 100, render: (_, row) => isSystemRole(row) ? '系统角色' : '自定义角色' },
        { title: '状态', dataIndex: 'status', width: 80, render: statusLabel },
        { title: '权限', render: (_, row) => {
          const labels = row.permissionCodes.map((code) => permissionNames.get(code) ?? code);
          if (row.code === 'eltd:employee') labels.push('绑定员工后可查看本人培训、完成学习、提交实践和查看本人档案');
          return labels.join('、') || '—';
        } },
        { title: '操作', width: 80, render: (_, row) => !isSystemRole(row) && <Button type="link" onClick={() => setEditing(row)}>编辑</Button> },
      ]} />
    {!error && editing && <FormEditor<Role> title={current ? '编辑角色' : '新增角色'} initial={current ?? { permissionCodes: [] }}
      close={() => setEditing(undefined)} disabled={!permissions} save={(value) => save({ ...value, id: current?.id }).unwrap()}
      confirm={({ status, permissionCodes }) => confirmDeactivation(current?.status, status, '角色', '停用后，此角色授予的权限将失效。')
        ?? (current && (permissionCodes.length !== current.permissionCodes.length
          || permissionCodes.some((code) => !current.permissionCodes.includes(code)))
          ? { title: '更新角色权限？', description: '拥有该角色的账号将使用更新后的权限。', okText: '确认更新' } : undefined)}>
      <Form.Item name="code" label="角色编码" rules={[{ required: true, whitespace: true }]}>
        <Input maxLength={64} disabled={Boolean(current)} />
      </Form.Item>
      <Form.Item name="name" label="角色名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      <Form.Item name="permissionCodes" label="权限">
        <Select mode="multiple" loading={permissionsLoading} optionFilterProp="label"
          options={permissions?.filter(({ code }) => !adminPermissions.has(code)).map(({ code, name }) => ({ value: code, label: name }))} />
      </Form.Item>
      <Form.Item noStyle shouldUpdate={(previous, next) => previous.permissionCodes !== next.permissionCodes}>
        {({ getFieldValue }) => {
          const selected: string[] = getFieldValue('permissionCodes') ?? [];
          const missing = [...new Set(selected.flatMap((code) => permissionDependencies[code] ?? []))]
            .filter((code) => !selected.includes(code));
          return missing.length > 0 && <Alert type="info" showIcon title="所选功能需要配套权限"
            description={`请核对账号的其他角色是否已在同一业务范围授予：${missing.map((code) => permissionNames.get(code) ?? code).join('、')}。`} />;
        }}
      </Form.Item>
      {current && <Form.Item name="status" label="状态"><Select options={statusOptions} /></Form.Item>}
    </FormEditor>}
  </Space>;
}
