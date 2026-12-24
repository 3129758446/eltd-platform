import { useState } from 'react';
import { Alert, Button, Card, Form, Input, Select, Space, Spin, Table } from 'antd';
import {
  useDepartmentTreeQuery, usePermissionsQuery, useReplaceRoleGrantsMutation, useRoleGrantsQuery, useRolesQuery,
  useSaveRoleMutation, useSaveSystemUserMutation, useSystemUsersQuery,
} from '../api/organization';
import type { ListQuery, Role, RoleGrants, SystemUser } from '../api/organization';
import { Editor, ListFilters, QueryError } from './fields';
import { confirmDeactivation, departmentOptions, statusLabel, statusOptions } from './options';

const scopeOptions = [
  { value: 'ALL', label: '全组织' },
  { value: 'DEPARTMENT', label: '指定部门' },
  { value: 'DEPARTMENT_TREE', label: '部门及下级' },
];
const systemRoleCodes = new Set(['admin', 'eltd:training-hr', 'eltd:department-lead', 'eltd:mentor', 'eltd:employee']);
const isSystemRole = (role: Role) => role.system || systemRoleCodes.has(role.code.toLowerCase());
const adminPermissions = new Set(['employee:bind', 'analytics:export:manage']);
const permissionDependencies: Record<string, string[]> = {
  'resource:category:manage': ['resource:read'],
  'resource:course:manage': ['resource:read'],
  'resource:course:publish': ['resource:read'],
  'training:template:manage': ['training:template:read', 'resource:read'],
  'training:template:publish': ['training:template:read', 'resource:read'],
  'training:plan:create': ['org:read', 'employee:read'],
  'training:plan:direct-publish': ['training:plan:create', 'employee:read', 'resource:read'],
  'training:profile:read': ['employee:read'],
  'analytics:export': ['analytics:read', 'job:read'],
  'employee:import': ['employee:manage', 'job:read'],
};

function GrantsEditor({ user, close }: { user: SystemUser; close: () => void }) {
  const { currentData, isFetching, error } = useRoleGrantsQuery(user.id, { refetchOnMountOrArgChange: true });
  const { data: tree, error: treeError } = useDepartmentTreeQuery();
  const [keyword, setKeyword] = useState('');
  const { currentData: roles, isFetching: rolesLoading, error: rolesError } = useRolesQuery({ keyword: keyword.trim() || undefined, pageSize: 100 });
  const [replace] = useReplaceRoleGrantsMutation();
  const departments = departmentOptions(tree ?? []);
  const roleOptions = (roles?.items ?? []).map((role) => ({
    value: role.id, label: role.name, disabled: role.code === 'admin' || role.status === 'INACTIVE',
  }));
  const ready = currentData && !isFetching && !error;
  return <Editor<RoleGrants> key={ready ? 'ready' : 'loading'} title={`角色授权 · ${user.displayName}`}
    initial={ready ? currentData : { grants: [] }} close={close} disabled={!ready}
    confirm={() => ({ title: '更新角色授权？', description: '保存将替换该账号的现有角色和数据范围。', okText: '确认更新' })}
    save={({ revision, grants }) => replace({
      id: user.id,
      revision,
      grants: grants.map(({ roleId, scopes }) => ({
        roleId, scopes: scopes.map((scope) => ({ ...scope, departmentId: scope.scopeType === 'ALL' ? null : scope.departmentId })),
      })),
    }).unwrap()}>
    <QueryError error={error ?? treeError ?? rolesError} />
    <Form.Item name="revision" hidden><Input type="hidden" /></Form.Item>
    {isFetching && <Spin />}
    {ready && <Form.List name="grants">
      {(fields, { add, remove }) => <Space orientation="vertical" style={{ width: '100%' }}>
        {fields.map((field) => <Card key={field.key} size="small"
          extra={<Button type="link" danger onClick={() => remove(field.name)}>删除角色授权</Button>}>
          <Form.Item name={[field.name, 'roleId']} label="角色" rules={[{ required: true }]}>
            <Select showSearch filterOption={false} onSearch={setKeyword} loading={rolesLoading} options={roleOptions} />
          </Form.Item>
          <Form.List name={[field.name, 'scopes']} rules={[{
            validator: (_, scopes) => scopes?.length ? Promise.resolve() : Promise.reject(new Error('至少添加一个范围')),
          }]}>
            {(scopes, operations, { errors }) => <>
              {scopes.map((scope) => <Space key={scope.key} wrap align="baseline">
                <Form.Item name={[scope.name, 'scopeType']} label="范围" rules={[{ required: true }]}>
                  <Select options={scopeOptions} style={{ width: 145 }} />
                </Form.Item>
                <Form.Item noStyle shouldUpdate>
                  {({ getFieldValue }) => getFieldValue(['grants', field.name, 'scopes', scope.name, 'scopeType']) !== 'ALL'
                    ? <Form.Item name={[scope.name, 'departmentId']} label="部门" rules={[{ required: true }]}>
                      <Select showSearch optionFilterProp="label" options={departments} style={{ width: 150 }} />
                    </Form.Item> : null}
                </Form.Item>
                <Button type="link" danger onClick={() => operations.remove(scope.name)}>删除范围</Button>
              </Space>)}
              <Button onClick={() => operations.add({ scopeType: 'DEPARTMENT', departmentId: null })}>添加范围</Button>
              <Form.ErrorList errors={errors} />
            </>}
          </Form.List>
        </Card>)}
        <Button onClick={() => add({ scopes: [{ scopeType: 'DEPARTMENT', departmentId: null }] })}>添加角色</Button>
      </Space>}
    </Form.List>}
  </Editor>;
}

export function Users({ canGrant, currentUserId }: { canGrant: boolean; currentUserId: string }) {
  const [query, setQuery] = useState<ListQuery>({ page: 1, pageSize: 20 });
  const { currentData, isFetching, error } = useSystemUsersQuery(query);
  const [save] = useSaveSystemUserMutation();
  const [editing, setEditing] = useState<SystemUser | 'create'>();
  const [granting, setGranting] = useState<SystemUser>();
  const current = editing === 'create' ? undefined : editing;

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <div className="eltd-list-toolbar" role="group" aria-label="列表筛选与操作">
      <ListFilters onChange={(filter) => setQuery((old) => ({ ...old, ...filter, page: 1 }))} />
      <Button className="eltd-list-action" type="primary" onClick={() => setEditing('create')}>新增账号</Button>
    </div>
    <QueryError error={error} />
    <Table<SystemUser> rowKey="id" dataSource={currentData?.items} loading={isFetching}
      pagination={{ current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })) }}
      columns={[
        { title: '用户名', dataIndex: 'username' }, { title: '显示名称', dataIndex: 'displayName' },
        { title: '状态', dataIndex: 'status', render: statusLabel },
        { title: '操作', render: (_, row) => <Space>
          <Button type="link" onClick={() => setEditing(row)}>编辑</Button>
          {canGrant && row.id !== currentUserId && <Button type="link" onClick={() => setGranting(row)}>角色授权</Button>}
        </Space> },
      ]} />
    {editing && <Editor<SystemUser & { initialPassword?: string }> title={current ? '编辑账号' : '新增账号'}
      initial={current ?? {}} close={() => setEditing(undefined)}
      confirm={({ status }) => confirmDeactivation(current?.status, status, '账号', '停用后，账号将无法登录，现有会话将被撤销。')}
      save={(value) => save({ ...value, id: current?.id }).unwrap()}>
      <Form.Item name="username" label="用户名" rules={[{ required: true, whitespace: true }]}>
        <Input maxLength={64} disabled={Boolean(current)} />
      </Form.Item>
      <Form.Item name="displayName" label="显示名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      {current
        ? <Form.Item name="status" label="状态"><Select options={statusOptions} disabled={current.id === currentUserId} /></Form.Item>
        : <Form.Item name="initialPassword" label="初始密码" rules={[{ required: true, min: 8 }]}>
          <Input.Password autoComplete="new-password" maxLength={128} />
        </Form.Item>}
    </Editor>}
    {granting && <GrantsEditor user={granting} close={() => setGranting(undefined)} />}
  </Space>;
}

export function Roles() {
  const [query, setQuery] = useState<ListQuery>({ page: 1, pageSize: 20 });
  const { currentData, isFetching, error } = useRolesQuery(query);
  const { data: permissions, isFetching: permissionsLoading, error: permissionsError } = usePermissionsQuery();
  const [save] = useSaveRoleMutation();
  const [editing, setEditing] = useState<Role | 'create'>();
  const current = editing === 'create' ? undefined : editing;
  const permissionNames = new Map(permissions?.map(({ code, name }) => [code, name]));
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <div className="eltd-list-toolbar" role="group" aria-label="列表筛选与操作">
      <ListFilters onChange={(filter) => setQuery((old) => ({ ...old, ...filter, page: 1 }))} />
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
    {editing && <Editor<Role> title={current ? '编辑角色' : '新增角色'} initial={current ?? { permissionCodes: [] }}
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
    </Editor>}
  </Space>;
}
