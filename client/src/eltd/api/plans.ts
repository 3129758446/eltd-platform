import { eltdApi } from './index';
import type { Page } from './organization';

export type PlanMode = 'QUICK' | 'PHASED';
export type EmployeeSelectionFilter = { deptId?: string; positionId?: string; keyword?: string; status?: 'ACTIVE' };
export type PlanSelection = { mode: 'EXPLICIT'; ids: string[] } |
  { mode: 'ALL_MATCHING'; filter: EmployeeSelectionFilter; excludedIds: string[] };
type DraftBase = { revision: number; name: string; startAt: string | null; dueAt: string | null; selection: PlanSelection | null };
export type QuickDraft = DraftBase & { courseVersionIds: string[] };
export type PhasedDraft = DraftBase & {
  templateVersionId: string | null; approverId: string | null; mentorId: string | null; reviewGraceDays: number | null;
};
export type Draft = QuickDraft | PhasedDraft;
export type PlanSummary = Pick<DraftBase, 'name' | 'revision' | 'startAt' | 'dueAt'> & {
  id: string; mode: PlanMode; status: string; ownerId: string; reviewUntil: string | null; allowedCommands: string[];
};
type Approval = { id: string; action: 'SUBMIT' | 'APPROVE' | 'REJECT' | 'WITHDRAW'; reason: string | null; createdAt: string };
export type PlanDetail = PlanSummary & {
  draft: Draft | null; approvals: Approval[]; memberCount: number; templateVersionId: string | null; jobId: string | null;
  approverId: string | null;
};
type OptionQuery = { keyword?: string; page: number; pageSize: number };
type Definition = { id: string; title: string; versionNo: number };
type Employee = { id: string; displayName: string; employeeNo: string; deptId: string; positionId: string; userId: string };
type EmployeeFilters = { departments: { id: string; name: string; parentId: string | null }[]; positions: { id: string; name: string }[] };
type PlanMember = { id: string; employeeName: string; deptSnapshotName: string; completedCount: number; totalCount: number;
  outcome: 'GRADUATED' | 'NOT_GRADUATED' | null };
type PublishReceipt = { id: string; jobId: string; jobStatus: string; status: string; revision: number };
type PublishJob = { id: string; status: string; attempt: number; successCount: number; failedCount: number;
  expectedCount: number | null; failureReason: string | null; allowedCommands: string[] };
export type SelectionPreview = { previewId: string; count: number; expiresAt: string; sample: Pick<Employee, 'id' | 'displayName' | 'deptId'>[] };

const path = '/api/v1/training-plans';
const planApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    plans: builder.query<Page<PlanSummary>, { page: number; mode?: PlanMode; keyword?: string }>({
      query: (params) => ({ url: path, params }),
      providesTags: ['Plans'],
    }),
    plan: builder.query<PlanDetail, string>({
      query: (id) => ({ url: path + '/' + id }),
    }),
    planMembers: builder.query<Page<PlanMember>, { id: string; page: number }>({
      query: ({ id, page }) => ({ url: path + '/' + id + '/members', params: { page } }),
      providesTags: ['Plans', 'Employees'],
    }),
    createPlan: builder.mutation<PlanDetail, { name: string; mode: PlanMode }>({
      query: (data) => ({ url: path, method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    savePlanDraft: builder.mutation<PlanDetail, { id: string; draft: Draft }>({
      query: ({ id, draft }) => ({ url: path + '/' + id + '/draft', method: 'PUT', data: draft }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    planEmployeeOptions: builder.query<Page<Employee>, OptionQuery & EmployeeSelectionFilter & { planId: string; revision: number }>({
      query: ({ planId, page, pageSize, deptId, positionId, keyword, status }) =>
        ({ url: path + '/employee-options', params: { planId, page, pageSize, deptId, positionId, keyword, status } }),
      providesTags: ['Employees', 'Users', 'Departments', 'Positions', 'RoleGrants'],
    }),
    planEmployeeFilters: builder.query<EmployeeFilters, void>({
      query: () => ({ url: path + '/employee-filters' }),
      providesTags: ['Employees', 'Departments', 'Positions', 'RoleGrants'],
    }),
    planTransferCandidates: builder.query<Page<PlanSummary>, { page: number; keyword?: string }>({
      query: (params) => ({ url: path + '/transfer-candidates', params }),
      providesTags: ['Plans', 'Employees', 'Users', 'RoleGrants'],
    }),
    planOwnerOptions: builder.query<Page<{ id: string; displayName: string }>, { id: string; page: number; revision: number; keyword?: string }>({
      query: ({ id, page, keyword }) => ({ url: path + '/' + id + '/owner-options', params: { page, keyword } }),
      providesTags: ['Plans', 'Employees', 'Users', 'RoleGrants'],
    }),
    transferPlanOwner: builder.mutation<PlanDetail, { id: string; revision: number; newOwnerId: string; reason: string }>({
      query: ({ id, ...data }) => ({ url: path + '/' + id + '/transfer-owner', method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    planDefinitionOptions: builder.query<Page<Definition>, OptionQuery & { id: string }>({
      query: ({ id, ...params }) => ({ url: path + '/' + id + '/definition-options', params }),
      providesTags: ['Courses', 'CourseVersion', 'Templates'],
    }),
    planAssigneeOptions: builder.query<Page<{ id: string; displayName: string }>,
      OptionQuery & { id: string; kind: 'APPROVER' | 'MENTOR'; revision: number }>({
      query: ({ id, kind, keyword, page, pageSize }) => ({
        url: path + '/' + id + '/assignee-options', params: { kind, keyword, page, pageSize },
      }),
      providesTags: ['Users', 'Roles', 'RoleGrants', 'Departments'],
    }),
    previewSelection: builder.mutation<SelectionPreview, { planId: string; revision: number; selection: PlanSelection }>({
      query: (data) => ({ url: '/api/v1/employees/selection-preview', method: 'POST', data }),
    }),
    submitPlan: builder.mutation<PlanDetail, { id: string; revision: number; previewId: string }>({
      query: ({ id, ...data }) => ({ url: path + '/' + id + '/submit', method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    planApprovals: builder.query<Page<PlanSummary>, { page: number; group: 'PENDING' | 'HISTORY'; keyword?: string }>({
      query: (params) => ({ url: '/api/v1/plan-approvals', params }),
      providesTags: ['Plans'],
    }),
    decidePlan: builder.mutation<PlanDetail, { id: string; revision: number; action: 'approve' | 'reject' | 'withdraw'; reason?: string }>({
      query: ({ id, action, ...data }) => ({ url: path + '/' + id + '/' + action, method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    publishTrainingPlan: builder.mutation<PublishReceipt, { id: string; revision: number; previewId?: string; key: string }>({
      query: ({ id, key, ...data }) => ({ url: path + '/' + id + (data.previewId ? '/direct-publish' : '/publish'),
        method: 'POST', headers: { 'Idempotency-Key': key }, data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    publishJob: builder.query<PublishJob, string>({
      query: (id) => ({ url: '/api/v1/jobs/' + id }),
      providesTags: (_result, _error, id) => [{ type: 'PublishJob', id }],
    }),
    retryPublishJob: builder.mutation<PublishJob, { id: string; expectedAttempt: number; key: string }>({
      query: ({ id, key, expectedAttempt }) => ({ url: '/api/v1/jobs/' + id + '/retry', method: 'POST',
        headers: { 'Idempotency-Key': key }, data: { expectedAttempt } }),
      invalidatesTags: (_result, error, { id }) => error ? [] : ['Plans', { type: 'PublishJob', id }],
    }),
  }),
});

export const {
  usePlansQuery, useLazyPlanQuery, usePlanMembersQuery, useCreatePlanMutation, useSavePlanDraftMutation, useLazyPlanEmployeeOptionsQuery,
  usePlanDefinitionOptionsQuery, usePreviewSelectionMutation,
  useSubmitPlanMutation, usePlanApprovalsQuery, useDecidePlanMutation,
  usePublishTrainingPlanMutation, usePublishJobQuery, useRetryPublishJobMutation,
  usePlanAssigneeOptionsQuery,
  usePlanEmployeeFiltersQuery, usePlanTransferCandidatesQuery, usePlanOwnerOptionsQuery, useTransferPlanOwnerMutation,
} = planApi;
export const usePublishJobState = planApi.endpoints.publishJob.useQueryState;
