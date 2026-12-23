import { eltdApi } from './index';
import type { Page } from './organization';

export type AnalyticsMetric = 'ALL' | 'GRADUATED' | 'OVERDUE' | 'OVERDUE_REVIEW_OPEN' | 'OVERDUE_AWAITING_ARCHIVE' | 'NOT_GRADUATED';
type MemberState = Exclude<AnalyticsMetric, 'ALL' | 'OVERDUE'> | 'IN_PROGRESS' | 'NOT_RECORDED';
type Filters = { planId?: string; deptId?: string };
type Counts = { memberCount: number; graduatedCount: number; overdueCount: number; overdueReviewOpenCount: number;
  overdueAwaitingArchiveCount: number; notGraduatedCount: number; completionRate: number | null };
export type DepartmentSummary = Counts & { deptSnapshotId: string; deptSnapshotName: string };
type Member = { id: string; planId: string; planName: string; planStatus: 'ACTIVE' | 'CLOSED'; employeeId: string; employeeName: string;
  deptSnapshotId: string; deptSnapshotName: string; completedCount: number | null; totalCount: number | null;
  dueAt: string; reviewUntil: string; memberState: MemberState };
const path = '/api/v1/analytics/training';
const tags = ['Plans', 'Learning', 'Employees', 'RoleGrants'] as const;

const api = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  trainingAnalytics: builder.query<{ asOf: string; overall: Counts; rows: DepartmentSummary[] }, Filters>({
    query: (params) => ({ url: path, params }),
    providesTags: tags,
  }),
  analyticsMembers: builder.query<Page<Member> & { asOf: string }, Filters & { page: number; metric: AnalyticsMetric }>({
    query: (params) => ({ url: path + '/members', params }),
    providesTags: tags,
  }),
  analyticsPlanOptions: builder.query<Page<{ id: string; name: string }>, { page: number; keyword?: string }>({
    query: (params) => ({ url: path + '/plan-options', params }),
    providesTags: tags,
  }),
}) });

export const { useTrainingAnalyticsQuery, useAnalyticsMembersQuery, useAnalyticsPlanOptionsQuery } = api;
