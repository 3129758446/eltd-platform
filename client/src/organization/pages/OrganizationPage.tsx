// 按账号权限组装组织人员标签，并处理档案返回的员工列表入口。
import { Alert, Tabs } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { useGetCurrentUserQuery } from '@/api';
import { AuditLogTab } from '../components/AuditLogTab';
import { DepartmentTab } from '../components/DepartmentTab';
import { EmployeeTab } from '../components/EmployeeTab';
import { PositionTab } from '../components/PositionTab';
import { RoleTab } from '../components/RoleTab';

// 页面应用全局授权控制维护入口，员工档案由列表返回的逐条权限决定。
export default function OrganizationPage() {
  const { data: user } = useGetCurrentUserQuery();
  const [params, setParams] = useSearchParams();
  const has = (code: string) => user?.permissionCodes.includes(code) ?? false;
  const global = (code: string) => user?.globalPermissionCodes.includes(code) ?? false;
  const items = [];
  if (has('org:read')) {
    items.push(
      { key: 'departments', label: '部门', children: <DepartmentTab editable={global('org:manage')} /> },
      { key: 'positions', label: '岗位', children: <PositionTab editable={global('org:manage')} /> },
    );
  }
  if (has('employee:read')) {
    items.push({ key: 'employees', label: '员工', children: <EmployeeTab editable={has('employee:manage')}
      currentUserId={user?.id} canGrant={global('system:roles')}
      canDelete={Boolean(user?.roleCodes.includes('admin')) && global('employee:manage')} /> });
  }
  if (global('system:roles')) items.push({ key: 'roles', label: '角色', children: <RoleTab /> });
  if (global('system:audit:read')) items.push({ key: 'audit', label: '审计记录', children: <AuditLogTab /> });
  const requestedTab = items.find(({ key }) => key === params.get('tab'));
  // URL 决定当前标签，浏览器前进、后退及权限变化都使用可访问的标签。
  return items.length ? <Tabs items={items} activeKey={requestedTab?.key ?? items[0].key}
    onChange={(key) => setParams((current) => {
      const next = new URLSearchParams(current);
      next.set('tab', key);
      return next;
    })} />
    : <Alert type="warning" showIcon title="没有组织人员管理权限" />;
}
