import { Alert, Tabs } from 'antd';
import { useGetCurrentUserQuery } from '../api';
import { Employees } from './Employees';
import { Departments, Positions } from './Structure';
import { Roles, Users } from './System';

export default function Organization() {
  const { data: user } = useGetCurrentUserQuery();
  const has = (code: string) => user?.permissionCodes.includes(code) ?? false;
  const items = [];
  if (has('org:read')) {
    items.push(
      { key: 'departments', label: '部门', children: <Departments editable={has('org:manage')} /> },
      { key: 'positions', label: '岗位', children: <Positions editable={has('org:manage')} /> },
    );
  }
  if (has('employee:read')) {
    items.push({ key: 'employees', label: '员工', children: <Employees editable={has('employee:manage')}
      canBind={has('system:users') && has('employee:bind') && has('employee:manage')} /> });
  }
  if (user && has('system:users')) {
    items.push({ key: 'users', label: '账号', children: <Users canGrant={has('system:roles')} currentUserId={user.id} /> });
  }
  if (has('system:roles')) items.push({ key: 'roles', label: '角色', children: <Roles /> });
  return items.length ? <Tabs items={items} /> : <Alert type="warning" showIcon title="没有组织人员管理权限" />;
}
