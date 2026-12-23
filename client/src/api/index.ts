import { createApi } from '@reduxjs/toolkit/query/react';
import { createAxiosBaseQuery } from './axios-base-query';
import { eltdHttp, eltdSession, withEltdAuthLock } from './session';
import type { CurrentUser, LoginSession } from './session';

type Health = { status: 'UP' | 'DEGRADED' | 'DOWN' };

export const eltdApi = createApi({
  reducerPath: 'eltdApi',
  baseQuery: createAxiosBaseQuery(eltdHttp, eltdSession),
  tagTypes: ['CurrentUser', 'Departments', 'Positions', 'Employees', 'Users', 'Roles', 'RoleGrants', 'CourseCategories', 'Courses', 'CourseVersion', 'AuditLogs', 'Templates', 'TemplateVersion', 'Plans', 'PublishJob', 'Learning', 'ResultExport', 'EmployeeImport'],
  endpoints: (builder) => ({
    getReadiness: builder.query<Health, void>({
      query: () => ({ url: '/health/ready', skipRefresh: true }),
    }),
    getCurrentUser: builder.query<CurrentUser, void>({
      query: () => ({ url: '/api/v1/auth/me' }),
      providesTags: ['CurrentUser'],
    }),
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
  }),
});

export const { useGetReadinessQuery, useGetCurrentUserQuery, useLoginMutation, useLogoutMutation } = eltdApi;
