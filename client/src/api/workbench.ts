import { eltdApi } from './index';

type Filters = { planId?: string; deptId?: string };
type Page<T> = { items: T[]; total: number; page: number; pageSize: number; asOf: string };
type ScopePage = Filters & { page: number };
type Todos = { asOf: string; pendingApprovals: number; pendingReviews: number; expiredReviews: number; pendingClosures: number };
type Closure = { id: string; name: string; reviewUntil: string };
type ExpiredReview = { id: string; planId: string; planName: string; employeeName: string; taskTitle: string; submittedAt: string;
  reviewUntil: string; canReadSubmission: boolean; canReadPlan: boolean };
const root = '/api/v1/workbench';
const workbenchApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    workbenchTodos: builder.query<Todos, Filters>({
      query: (params) => ({ url: root + '/todos', params }),
      providesTags: ['Plans', 'Learning', 'Employees', 'RoleGrants'],
    }),
    workbenchClosures: builder.query<Page<Closure>, ScopePage>({
      query: (params) => ({ url: root + '/closures', params }),
      providesTags: ['Plans', 'Learning', 'Employees', 'RoleGrants'],
    }),
    workbenchExpiredReviews: builder.query<Page<ExpiredReview>, ScopePage>({
      query: (params) => ({ url: root + '/expired-reviews', params }),
      providesTags: ['Plans', 'Learning', 'Employees', 'RoleGrants'],
    }),
  }),
});

export const { useWorkbenchTodosQuery, useWorkbenchClosuresQuery, useWorkbenchExpiredReviewsQuery } = workbenchApi;
