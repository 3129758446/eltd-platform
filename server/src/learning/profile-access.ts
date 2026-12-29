// 提供档案、员工列表入口和相关证据访问共用的权限范围计算。
import type { OrganizationAccess } from '../organization/organization-access';

// 计算管理端读取员工档案所需的有效权限范围。
export async function profileReadScope(access: OrganizationAccess, employeeScope?: Set<string> | null) {
  // 员工目录可以跨部门开放，档案读取仍须同时覆盖员工所在部门。
  const [employee, profile] = await Promise.all([
    employeeScope === undefined ? access.departmentScope('employee:read') : employeeScope,
    access.departmentScope('training:profile:read'),
  ]);
  if (employee === undefined || profile === undefined) return undefined;
  if (employee === null) return profile;
  if (profile === null) return employee;
  return new Set([...employee].filter((id) => profile.has(id)));
}
