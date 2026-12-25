import { eltdApi } from './index';

export type Status = 'ACTIVE' | 'INACTIVE';
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
export type ListQuery = { page?: number; pageSize?: number; keyword?: string; status?: Status };
export type EmployeeQuery = ListQuery & { deptId?: string; positionId?: string; sort?: 'employeeNo' | 'displayName' | 'createdAt' };
export type Department = { id: string; parentId: string | null; status: Status; name: string };
export type DepartmentNode = Department & { activeEmployeeCount: number | null; children: DepartmentNode[] };
export type Position = { id: string; code: string; name: string; status: Status };
export type PositionRow = Position & { activeEmployeeCount: number | null };
export type Employee = {
  id: string; employeeNo: string; displayName: string; deptId: string; positionId: string; status: Status; userId: string | null;
};
export type EmployeeRow = Employee & { roles: { code: string; name: string }[]; canReadTrainingProfile: boolean };
export type Role = Position & { system: boolean; permissionCodes: string[] };
export type Permission = { code: string; name: string };
export type Scope = { scopeType: 'ALL' | 'DEPARTMENT' | 'DEPARTMENT_TREE'; departmentId: string | null };
type RoleGrant = { roleId: string; scopes: Scope[] };
export type AuditEvent = {
  id: string; actorId: string | null; action: string; resourceType: string; resourceId: string; requestId: string; createdAt: string;
};
export type RoleGrants = { revision: number; grants: RoleGrant[] };

const root = '/api/v1';
const organizationApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    auditLogs: builder.query<Page<AuditEvent>, { page: number; pageSize: number; action?: string }>({
      query: (params) => ({ url: root + '/system/audit-logs', params }),
      providesTags: ['AuditLogs'],
    }),
    departmentTree: builder.query<DepartmentNode[], void>({
      query: () => ({ url: root + '/departments/tree' }),
      providesTags: ['Departments', 'Employees'],
    }),
    saveDepartment: builder.mutation<Department, { id?: string; name: string; parentId: string | null; status?: Status }>({
      query: ({ id, status, ...data }) => id
        ? { url: root + '/departments/' + id, method: 'PATCH', data: { ...data, status } }
        : { url: root + '/departments', method: 'POST', data },
      invalidatesTags: (_result, error) => error ? [] : ['Departments', 'Employees'],
    }),
    positions: builder.query<Page<PositionRow>, ListQuery>({
      query: (params) => ({ url: root + '/positions', params }),
      providesTags: ['Positions', 'Employees'],
    }),
    positionOptions: builder.query<Position[], void>({
      async queryFn(_arg, _api, _extra, request) {
        const positions: Position[] = [];
        for (let page = 1; ; page++) {
          const result = await request({ url: root + '/positions', params: { page, pageSize: 100 } });
          if (result.error) return { error: result.error };
          const batch = result.data as Page<Position>;
          positions.push(...batch.items);
          if (!batch.items.length || positions.length >= batch.total) return { data: positions };
        }
      },
      providesTags: ['Positions'],
    }),
    savePosition: builder.mutation<Position, { id?: string; code: string; name: string; status?: Status }>({
      query: ({ id, code, name, status }) => id
        ? { url: root + '/positions/' + id, method: 'PATCH', data: { name, status } }
        : { url: root + '/positions', method: 'POST', data: { code, name } },
      invalidatesTags: (_result, error) => error ? [] : ['Positions'],
    }),
    employees: builder.query<Page<EmployeeRow>, EmployeeQuery>({
      query: (params) => ({ url: root + '/employees', params }),
      providesTags: ['Employees'],
    }),
    saveEmployee: builder.mutation<Employee, {
      id?: string; employeeNo: string; displayName: string; deptId: string; positionId: string; status?: Status;
    }>({
      query: ({ id, employeeNo, status, ...data }) => id
        ? { url: root + '/employees/' + id, method: 'PATCH', data: { ...data, status } }
        : { url: root + '/employees', method: 'POST', data: { ...data, employeeNo } },
      invalidatesTags: (_result, error) => error ? [] : ['Employees', 'Users', 'CurrentUser'],
    }),
    deleteEmployee: builder.mutation<{ id: string }, string>({
      query: (id) => ({ url: root + '/employees/' + id, method: 'DELETE' }),
      invalidatesTags: (_result, error) => error ? [] : ['Employees', 'Users', 'AuditLogs'],
    }),
    roles: builder.query<Page<Role>, ListQuery>({
      query: (params) => ({ url: root + '/system/roles', params }),
      providesTags: ['Roles'],
    }),
    saveRole: builder.mutation<Role, { id?: string; code: string; name: string; status?: Status; permissionCodes: string[] }>({
      query: ({ id, code, name, status, permissionCodes }) => id
        ? { url: root + '/system/roles/' + id, method: 'PATCH', data: { name, status, permissionCodes } }
        : { url: root + '/system/roles', method: 'POST', data: { code, name, permissionCodes } },
      invalidatesTags: (_result, error) => error ? [] : ['Roles', 'Employees', 'CurrentUser', 'AuditLogs'],
    }),
    permissions: builder.query<Permission[], void>({
      query: () => ({ url: root + '/system/permissions' }),
    }),
    roleGrants: builder.query<RoleGrants, string>({
      query: (id) => ({ url: root + '/system/users/' + id + '/role-grants' }),
      providesTags: (_result, _error, id) => [{ type: 'RoleGrants', id }],
    }),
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
