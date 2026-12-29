// 集中声明系统角色，并计算 HR 目录读取权限的有效范围。
import type { ScopeDto } from './organization.dto';

const trainingHr = 'eltd:training-hr';
const systemRoleCodes = new Set(['admin', trainingHr, 'eltd:department-lead', 'eltd:mentor', 'eltd:employee']);
const directoryReadPermissions = new Set(['org:read', 'employee:read']);

// 按规范化编码识别应受保护的系统预置角色。
export function isSystemRole(code: string) {
  return systemRoleCodes.has(code.toLowerCase());
}

export interface PermissionGrant {
  roleCode: string;
  permissionCode: string | null;
  scopeType: ScopeDto['scopeType'];
}

// HR 可跨部门查看人员目录。计划、档案等权限继续使用各自的授权范围。
export function effectiveScopeType({ roleCode, permissionCode, scopeType }: PermissionGrant): ScopeDto['scopeType'] {
  return roleCode === trainingHr && permissionCode && directoryReadPermissions.has(permissionCode) ? 'ALL' : scopeType;
}
