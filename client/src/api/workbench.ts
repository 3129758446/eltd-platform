// 查询按权限裁剪的待办汇总、待关闭计划和到期审核明细。
import { eltdApi } from './index';
import type { Page } from './types';

export type WorkbenchFilters = { planId?: string; deptId?: string };
// 待办分页使用统一的统计时刻。
type WorkbenchPage<T> = Page<T> & { asOf: string };
type ScopePage = WorkbenchFilters & { page: number };
// 当前权限内各业务待办的分类计数。
type Todos = { asOf: string; pendingApprovals: number; pendingReviews: number; expiredReviews: number; pendingClosures: number };
type Closure = { id: string; name: string; reviewUntil: string };
// 已到期但待归档的实践。跳转入口依据逐行返回的权限。
type ExpiredReview = { id: string; planId: string; planName: string; employeeName: string; taskTitle: string; submittedAt: string;
  reviewUntil: string; canReadSubmission: boolean; canReadPlan: boolean };
const root = '/api/v1/workbench';

// 待办总览和明细使用相同的刷新频率，进入页面时立即拉取。
export const workbenchPolling = { pollingInterval: 15_000, refetchOnMountOrArgChange: true };

const workbenchApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    // 按计划或部门读取可处理的待办计数和统计时刻。
    workbenchTodos: builder.query<Todos, WorkbenchFilters>({
      query: (params) => ({ url: root + '/todos', params }),
      providesTags: ['Plans', 'Learning', 'Employees', 'RoleGrants'],
    }),
    // 分页读取当前有权关闭的培训计划。
    workbenchClosures: builder.query<WorkbenchPage<Closure>, ScopePage>({
      query: (params) => ({ url: root + '/closures', params }),
      providesTags: ['Plans', 'Learning', 'Employees', 'RoleGrants'],
    }),
    // 分页读取到期审核，逐条返回是否可打开计划及提交详情。
    workbenchExpiredReviews: builder.query<WorkbenchPage<ExpiredReview>, ScopePage>({
      query: (params) => ({ url: root + '/expired-reviews', params }),
      providesTags: ['Plans', 'Learning', 'Employees', 'RoleGrants'],
    }),
  }),
});

export const { useWorkbenchTodosQuery, useWorkbenchClosuresQuery, useWorkbenchExpiredReviewsQuery } = workbenchApi;
