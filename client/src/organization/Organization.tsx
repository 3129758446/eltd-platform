import { useState } from 'react';
import { Alert, Input, Space, Table, Tabs } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../api';
import { useAuditLogsQuery } from '../api/organization';
import type { AuditEvent } from '../api/organization';
import { Employees } from './Employees';
import { QueryError } from './fields';
import { Departments, Positions } from './Structure';
import { Roles, Users } from './System';

function AuditLogs() {
  const [query, setQuery] = useState<{ page: number; pageSize: number; action?: string }>({ page: 1, pageSize: 20 });
  const { currentData, error, isFetching } = useAuditLogsQuery(query, { refetchOnMountOrArgChange: true });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Input.Search placeholder="筛选操作代码" allowClear maxLength={100}
      onSearch={(action) => setQuery((old) => ({ ...old, page: 1, action: action.trim() || undefined }))} />
    <QueryError error={error} />
    <Table<AuditEvent> rowKey="id" loading={isFetching} dataSource={currentData?.items}
      pagination={{ current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })) }}
      columns={[
        { title: '时间', dataIndex: 'createdAt', render: (value: string) => new Date(value).toLocaleString('zh-CN') },
        { title: '操作', dataIndex: 'action' },
        { title: '资源类型', dataIndex: 'resourceType' },
        { title: '资源 ID', dataIndex: 'resourceId' },
        { title: '操作者 ID', dataIndex: 'actorId', render: (id: string | null) => id ?? '系统' },
        { title: '请求 ID', dataIndex: 'requestId' },
      ]} />
  </Space>;
}

export default function Organization() {
  const { data: user } = useGetCurrentUserQuery();
  const [params] = useSearchParams();
  const has = (code: string) => user?.permissionCodes.includes(code) ?? false;
  const global = (code: string) => user?.globalPermissionCodes.includes(code) ?? false;
  const items = [];
  if (has('org:read')) {
    items.push(
      { key: 'departments', label: '部门', children: <Departments editable={global('org:manage')} /> },
      { key: 'positions', label: '岗位', children: <Positions editable={global('org:manage')} /> },
    );
  }
  if (has('employee:read')) {
    items.push({ key: 'employees', label: '员工', children: <Employees editable={has('employee:manage')}
      canReadProfile={has('training:profile:read')}
      canBind={Boolean(user?.roleCodes.includes('admin')) && global('system:users') && global('employee:bind') && global('employee:manage')} /> });
  }
  if (user && global('system:users')) {
    items.push({ key: 'users', label: '账号', children: <Users canGrant={global('system:roles')} currentUserId={user.id} /> });
  }
  if (global('system:roles')) items.push({ key: 'roles', label: '角色', children: <Roles /> });
  if (global('system:audit:read')) items.push({ key: 'audit', label: '审计记录', children: <AuditLogs /> });
  const requestedTab = items.find(({ key }) => key === params.get('tab'));
  return items.length ? <Tabs items={items} defaultActiveKey={requestedTab?.key} />
    : <Alert type="warning" showIcon title="没有组织人员管理权限" />;
}
