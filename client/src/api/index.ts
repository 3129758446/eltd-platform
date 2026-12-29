// 注册全局 RTK Query 实例和基础认证接口，其他业务在此实例上注册端点。完整 HTTP 契约见 docs/ELTD-OPENAPI.json。
import { createApi } from '@reduxjs/toolkit/query/react';
import { createAxiosBaseQuery } from './axios-base-query';
import { eltdHttp, eltdSession, withEltdAuthLock } from './session';
import type { CurrentUser, LoginSession } from './session';

// 服务就绪探针返回的状态摘要。
type Health = { status: 'UP' | 'DEGRADED' | 'DOWN' };

export const eltdApi = createApi({
  reducerPath: 'eltdApi',
  baseQuery: createAxiosBaseQuery(eltdHttp, eltdSession),
  tagTypes: ['CurrentUser', 'Departments', 'Positions', 'Employees', 'Users', 'Roles', 'RoleGrants', 'CourseCategories', 'Courses', 'CourseVersion', 'AuditLogs', 'Templates', 'TemplateVersion', 'Plans', 'PublishJob', 'Learning', 'ResultExport', 'EmployeeImport'],
  endpoints: (builder) => ({
    // 读取服务就绪状态，允许在无会话时检查，且跳过令牌刷新。
    getReadiness: builder.query<Health, void>({
      query: () => ({ url: '/health/ready', skipRefresh: true }),
    }),
    // 读取本标签页当前身份、权限集合和授权版本，供路由守卫与缓存监听使用。
    getCurrentUser: builder.query<CurrentUser, void>({
      query: () => ({ url: '/api/v1/auth/me' }),
      providesTags: ['CurrentUser'],
    }),
    // 使用员工工号或管理员用户名登录。等待在途续期结束后安装新会话。
    login: builder.mutation<LoginSession, { username: string; password: string }>({
      async queryFn(credentials, _api, _extra, request) {
        await eltdSession.beginTransition();
        const result = await withEltdAuthLock(async () => request({
          url: '/api/v1/auth/login', method: 'POST', data: credentials, skipRefresh: true,
        }));
        const session = result.data as LoginSession | undefined;
        eltdSession.endTransition(session);
        return result.error ? { error: result.error } : { data: session! };
      },
      invalidatesTags: (_result, error) => error ? [] : ['CurrentUser'],
    }),
    // 注销当前标签页绑定的账号。服务端告知账号已切换时，清理本地旧会话。
    logout: builder.mutation<null, void>({
      async queryFn(_arg, _api, _extra, request) {
        await eltdSession.beginTransition();
        const account = eltdSession.expectedAccount();
        const result = await withEltdAuthLock(async () => request({
          url: '/api/v1/auth/logout', method: 'POST', skipRefresh: true,
          headers: account ? { 'X-ELTD-Account': account } : undefined,
        }));
        const failure = result.error?.reason === 'SESSION_CHANGED' ? undefined : result.error;
        eltdSession.endTransition(failure ? undefined : null);
        return failure ? { error: failure } : { data: null };
      },
    }),
    // 提交当前密码和新密码。修改成功后清除已被服务端撤销的会话。
    changePassword: builder.mutation<null, { oldPassword: string; newPassword: string }>({
      async queryFn(credentials, _api, _extra, request) {
        const result = await request({ url: '/api/v1/auth/password', method: 'PATCH', data: credentials });
        if (result.error) return { error: result.error };
        // 服务端已撤销会话，阻止在途刷新恢复旧令牌。
        await eltdSession.beginTransition();
        eltdSession.endTransition(null);
        return { data: null };
      },
    }),
  }),
});

export const { useGetReadinessQuery, useGetCurrentUserQuery, useLoginMutation, useLogoutMutation, useChangePasswordMutation } = eltdApi;
