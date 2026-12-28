// 定义角色表单的业务权限依赖与系统角色识别规则。
import type { Role } from '../../api/organization';

const systemRoleCodes = new Set(['admin', 'eltd:training-hr', 'eltd:department-lead', 'eltd:mentor', 'eltd:employee']);

// 新版角色记录优先使用服务端标记，保留固定系统角色编码以兼容旧数据。
export const isSystemRole = (role: Role) => role.system || systemRoleCodes.has(role.code.toLowerCase());

export const adminPermissions = new Set(['analytics:export:manage']);

export const permissionDependencies: Record<string, string[]> = {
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
