// 维护部门、岗位、员工目录、系统角色和审计查询。
import { eltdApi } from './index';

import { readAllPages } from './pagination';
import type { ListQuery, Page, Status } from './types';

// 员工列表的分页筛选及允许的排序字段。
export type EmployeeQuery = ListQuery & { deptId?: string; positionId?: string; sort?: 'employeeNo' | 'displayName' | 'createdAt' };
export type Department = { id: string; parentId: string | null; status: Status; name: string };
// 部门树节点，人数不可读取时以 null 表示。
export type DepartmentNode = Department & { activeEmployeeCount: number | null; children: DepartmentNode[] };
export type Position = { id: string; code: string; name: string; status: Status };
// 岗位列表行，人数不可读取时以 null 表示。
export type PositionRow = Position & { activeEmployeeCount: number | null };
// 员工基础字段，userId 表示绑定的登录账号。
export type Employee = {
  id: string; employeeNo: string; displayName: string; deptId: string; positionId: string; status: Status; userId: string | null;
};
// 员工列表行，附带角色摘要和培训档案访问判断。
export type EmployeeRow = Employee & { roles: { code: string; name: string }[]; canReadTrainingProfile: boolean };
// 权限角色及权限码。system 标记系统预置角色。
export type Role = Position & { system: boolean; permissionCodes: string[] };
export type Permission = { code: string; name: string };
// 角色数据范围，可授权全组织、指定部门或含下级部门。
export type Scope = { scopeType: 'ALL' | 'DEPARTMENT' | 'DEPARTMENT_TREE'; departmentId: string | null };
type RoleGrant = { roleId: string; scopes: Scope[] };
// 审计摘要，requestId 用于关联日志。
export type AuditEvent = {
  id: string; actorId: string | null; action: string; resourceType: string; resourceId: string; requestId: string; createdAt: string;
};
// 账号角色授权列表。整组替换时提交当前修订。
export type RoleGrants = { revision: number; grants: RoleGrant[] };

const root = '/api/v1';
const organizationApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    // 按事件类型分页查询系统审计记录，请求 ID 可用于日志对账。
    auditLogs: builder.query<Page<AuditEvent>, { page: number; pageSize: number; action?: string }>({
      query: (params) => ({ url: root + '/system/audit-logs', params }),
      providesTags: ['AuditLogs'],
    }),
    // 读取当前授权范围内的部门树及服务端统计的人数。
    departmentTree: builder.query<DepartmentNode[], void>({
      query: () => ({ url: root + '/departments/tree' }),
      providesTags: ['Departments', 'Employees'],
    }),
    // 新建部门时提交名称及父级。编辑时可更新状态。
    saveDepartment: builder.mutation<Department, { id?: string; name: string; parentId: string | null; status?: Status }>({
      query: ({ id, status, ...data }) => id
        ? { url: root + '/departments/' + id, method: 'PATCH', data: { ...data, status } }
        : { url: root + '/departments', method: 'POST', data },
      invalidatesTags: (_result, error) => error ? [] : ['Departments', 'Employees'],
    }),
    // 按状态、关键词和分页查询岗位，并返回有权限读取的员工数。
    positions: builder.query<Page<PositionRow>, ListQuery>({
      query: (params) => ({ url: root + '/positions', params }),
      providesTags: ['Positions', 'Employees'],
    }),
    // 逐页读取岗位，供员工表单选择岗位及显示历史岗位名称。
    positionOptions: builder.query<Position[], void>({
      queryFn: (_arg, _api, _extra, request) => readAllPages<Position>((page) =>
        request({ url: root + '/positions', params: { page, pageSize: 100 } })),
      providesTags: ['Positions'],
    }),
    // 新建岗位提交编码和名称；编辑岗位更新名称及状态。
    savePosition: builder.mutation<Position, { id?: string; code: string; name: string; status?: Status }>({
      query: ({ id, code, name, status }) => id
        ? { url: root + '/positions/' + id, method: 'PATCH', data: { name, status } }
        : { url: root + '/positions', method: 'POST', data: { code, name } },
      invalidatesTags: (_result, error) => error ? [] : ['Positions'],
    }),
    // 按部门、岗位、状态和排序条件读取员工，返回角色标签和逐行档案权限。
    employees: builder.query<Page<EmployeeRow>, EmployeeQuery>({
      query: (params) => ({ url: root + '/employees', params }),
      providesTags: ['Employees'],
    }),
    // 新建员工使用工号开通登录。编辑通过员工 ID 更新资料和状态。
    saveEmployee: builder.mutation<Employee, {
      id?: string; employeeNo: string; displayName: string; deptId: string; positionId: string; status?: Status;
    }>({
      query: ({ id, employeeNo, status, ...data }) => id
        ? { url: root + '/employees/' + id, method: 'PATCH', data: { ...data, status } }
        : { url: root + '/employees', method: 'POST', data: { ...data, employeeNo } },
      invalidatesTags: (_result, error) => error ? [] : ['Employees', 'Users', 'CurrentUser'],
    }),
    // 删除允许删除的员工，并使目录和审计记录重新读取。
    deleteEmployee: builder.mutation<{ id: string }, string>({
      query: (id) => ({ url: root + '/employees/' + id, method: 'DELETE' }),
      invalidatesTags: (_result, error) => error ? [] : ['Employees', 'Users', 'AuditLogs'],
    }),
    // 分页读取系统角色与自定义角色的权限码。
    roles: builder.query<Page<Role>, ListQuery>({
      query: (params) => ({ url: root + '/system/roles', params }),
      providesTags: ['Roles'],
    }),
    // 保存自定义角色及权限集合，更新后重新校验当前会话授权。
    saveRole: builder.mutation<Role, { id?: string; code: string; name: string; status?: Status; permissionCodes: string[] }>({
      query: ({ id, code, name, status, permissionCodes }) => id
        ? { url: root + '/system/roles/' + id, method: 'PATCH', data: { name, status, permissionCodes } }
        : { url: root + '/system/roles', method: 'POST', data: { code, name, permissionCodes } },
      invalidatesTags: (_result, error) => error ? [] : ['Roles', 'Employees', 'CurrentUser', 'AuditLogs'],
    }),
    // 读取系统定义的权限字典，用于角色权限名称和选项。
    permissions: builder.query<Permission[], void>({
      query: () => ({ url: root + '/system/permissions' }),
    }),
    // 读取账号当前授权及修订，授权范围可包含指定部门或部门树。
    roleGrants: builder.query<RoleGrants, string>({
      query: (id) => ({ url: root + '/system/users/' + id + '/role-grants' }),
      providesTags: (_result, _error, id) => [{ type: 'RoleGrants', id }],
    }),
    // 按修订整组替换角色授权，并刷新账号与员工的授权视图。
    replaceRoleGrants: builder.mutation<RoleGrants, RoleGrants & { id: string }>({
      query: ({ id, ...data }) => ({ url: root + '/system/users/' + id + '/role-grants', method: 'PUT', data }),
      invalidatesTags: (_result, error, { id }) => error ? [] : [{ type: 'RoleGrants', id }, 'Employees', 'CurrentUser', 'AuditLogs'],
    }),
  }),
});

export const {
  useAuditLogsQuery,
  useDepartmentTreeQuery, useSaveDepartmentMutation, usePositionsQuery, usePositionOptionsQuery, useSavePositionMutation,
  useEmployeesQuery, useSaveEmployeeMutation, useDeleteEmployeeMutation,
  useRolesQuery, useSaveRoleMutation, usePermissionsQuery, useRoleGrantsQuery, useReplaceRoleGrantsMutation,
} = organizationApi;
