// 读取培训统计汇总、成员明细及计划筛选选项。
import { eltdApi } from './index';
import type { Page } from './types';

// 统计和导出共用的指标筛选值。
export type AnalyticsMetric = 'ALL' | 'GRADUATED' | 'OVERDUE' | 'OVERDUE_REVIEW_OPEN' | 'OVERDUE_AWAITING_ARCHIVE' | 'NOT_GRADUATED';
type MemberState = Exclude<AnalyticsMetric, 'ALL' | 'OVERDUE'> | 'IN_PROGRESS' | 'NOT_RECORDED';
type Filters = { planId?: string; deptId?: string };
// 统计桶的计数及结业比例。范围内没有成员时比例为 null。
type Counts = { memberCount: number; graduatedCount: number; overdueCount: number; overdueReviewOpenCount: number;
  overdueAwaitingArchiveCount: number; notGraduatedCount: number; completionRate: number | null };
// 按下发时的部门快照汇总。
export type DepartmentSummary = Counts & { deptSnapshotId: string; deptSnapshotName: string };
// 统计明细使用成员及部门快照，未生成的学习进度可为空。
type Member = { id: string; planId: string; planName: string; planStatus: 'ACTIVE' | 'CLOSED'; employeeId: string; employeeName: string;
  deptSnapshotId: string; deptSnapshotName: string; completedCount: number | null; totalCount: number | null;
  dueAt: string; reviewUntil: string; memberState: MemberState };
const path = '/api/v1/analytics/training';
const tags = ['Plans', 'Learning', 'Employees', 'RoleGrants'] as const;

const api = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  // 返回指定计划或部门范围的总体指标、部门明细及统计时间。
  trainingAnalytics: builder.query<{ asOf: string; overall: Counts; rows: DepartmentSummary[] }, Filters>({
    query: (params) => ({ url: path, params }),
    providesTags: tags,
  }),
  // 按指标分页返回成员快照与学习进度，筛选口径与结果导出一致。
  analyticsMembers: builder.query<Page<Member> & { asOf: string }, Filters & { page: number; metric: AnalyticsMetric }>({
    query: (params) => ({ url: path + '/members', params }),
    providesTags: tags,
  }),
  // 搜索可用于当前统计的计划选项，只返回授权范围内的计划。
  analyticsPlanOptions: builder.query<Page<{ id: string; name: string }>, { page: number; keyword?: string }>({
    query: (params) => ({ url: path + '/plan-options', params }),
    providesTags: tags,
  }),
}) });

export const { useTrainingAnalyticsQuery, useAnalyticsMembersQuery, useAnalyticsPlanOptionsQuery } = api;
