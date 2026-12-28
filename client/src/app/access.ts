// 判断会话可进入哪些工作区和作业类型。
import type { CurrentUser } from '../api/session';

// 会话里的权限决定入口是否可见。部门范围和数据归属由接口校验。
export function canManage(user: CurrentUser) {
  return user.permissionCodes.includes('workspace:admin');
}

export function canUsePlans(user: CurrentUser) {
  return user.permissionCodes.some((code) => ['training:plan:create', 'training:plan:approve', 'training:plan:transfer-owner'].includes(code));
}

export function canUseWorkbench(user: CurrentUser) {
  return user.permissionCodes.some((code) => ['training:plan:create', 'training:plan:approve', 'practice:review'].includes(code));
}

export function canReplaceMentors(user: CurrentUser) {
  return user.permissionCodes.includes('training:plan:reassign-mentor');
}

export function getJobAccess(user: CurrentUser) {
  const canReadJobs = user.permissionCodes.includes('job:read');
  const canExport = canReadJobs && user.permissionCodes.includes('analytics:read') && user.permissionCodes.includes('analytics:export');
  const canImport = canReadJobs && user.permissionCodes.includes('employee:manage') && user.permissionCodes.includes('employee:import');
  const canPublish = canReadJobs && user.permissionCodes.includes('training:plan:create');
  return { canPublish, canImport, canExport };
}
