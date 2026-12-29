// 提供培训计划、人员选择、审批、导师替换及发布作业的客户端接口。
import { eltdApi } from './index';
import type { Page } from './types';

// 快速培训和阶段培养两种计划模式。
export type PlanMode = 'QUICK' | 'PHASED';
// 服务端解析的选人范围，部门条件包含下级部门。
export type EmployeeSelectionFilter = { deptId?: string; positionId?: string; keyword?: string; status?: 'ACTIVE' };
// 显式提交员工 ID，或按筛选匹配并排除指定员工。
export type PlanSelection = { mode: 'EXPLICIT'; ids: string[] } |
  { mode: 'ALL_MATCHING'; filter: EmployeeSelectionFilter; excludedIds: string[] };
type DraftBase = { revision: number; name: string; startAt: string | null; dueAt: string | null; selection: PlanSelection | null };
type QuickDraft = DraftBase & { courseVersionIds: string[] };
type PhasedDraft = DraftBase & {
  templateVersionId: string | null; approverId: string | null; mentorId: string | null; reviewGraceDays: number | null;
};
// 计划保存内容包含修订，按计划模式选择对应字段。
export type Draft = QuickDraft | PhasedDraft;
type PlanSummary = Pick<DraftBase, 'name' | 'revision' | 'startAt' | 'dueAt'> & {
  id: string; mode: PlanMode; status: string; ownerId: string; reviewUntil: string | null; allowedCommands: string[];
};
type Approval = { id: string; action: 'SUBMIT' | 'APPROVE' | 'REJECT' | 'WITHDRAW'; reason: string | null; createdAt: string };
// 可见的计划详情，包含草稿、审批、冻结清单或发布摘要。
export type PlanDetail = PlanSummary & {
  draft: Draft | null; approvals: Approval[]; memberCount: number; expectedTaskCount: number | null;
  templateVersionId: string | null; jobId: string | null;
  publishProgress?: { status: string; expectedCount: number; successCount: number; failedCount: number } | null;
  frozenTasks?: { stageTitle: string; title: string; type: string; courseTitle: string | null; courseVersionNo: number | null }[];
  approverId: string | null; cancellationReason: string | null;
};
type OptionQuery = { keyword?: string; page: number; pageSize: number };
// 可更换导师的计划成员及其计划修订。
export type MentorAssignment = { id: string; planId: string; planName: string; revision: number; employeeName: string;
  deptName: string; mentorName: string | null; reviewUntil: string };
type Definition = { id: string; title: string; versionNo: number };
type Employee = { id: string; displayName: string; employeeNo: string; deptId: string; positionId: string; userId: string };
type EmployeeFilters = { departments: { id: string; name: string; parentId: string | null }[]; positions: { id: string; name: string }[] };
type PlanMember = { id: string; employeeName: string; deptSnapshotName: string; completedCount: number; totalCount: number;
  outcome: 'GRADUATED' | 'NOT_GRADUATED' | null };
// 发布命令已受理的回执，最终状态需读取作业。
type PublishReceipt = { id: string; jobId: string; jobStatus: string; status: string; revision: number };
// 下发作业及本轮进度。allowedCommands 由服务端计算。
export type PublishJob = { id: string; planId: string; planName: string; createdAt: string; startedAt: string | null; finishedAt: string | null;
  status: string; attempt: number; successCount: number; failedCount: number;
  expectedCount: number | null; failureReason: string | null; allowedCommands: string[] };
type JobItem = { id: string; itemKey: string; status: 'SUCCEEDED' | 'FAILED'; errorCode: string | null; updatedAt: string };
// 批量命令中的作业及调用者确认的执行轮次。
type RetryItem = { jobId: string; expectedAttempt: number };
// 单项重试的受理、原请求重放或拒绝结果。
type BatchRetryResult = { jobId: string; outcome: 'ACCEPTED' | 'REPLAYED'; attempt: number; status: string } |
  { jobId: string; outcome: 'REJECTED'; reason: string; message: string };
// 服务端生成的名单预览。提交时带上 previewId 并由后端复核。
type SelectionPreview = { previewId: string; count: number; expiresAt: string; sample: Pick<Employee, 'id' | 'displayName' | 'deptId'>[] };

const path = '/api/v1/training-plans';
const planApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    // 按模式和关键词分页查询当前可管理的计划。
    plans: builder.query<Page<PlanSummary>, { page: number; mode?: PlanMode; keyword?: string }>({
      query: (params) => ({ url: path, params }),
      providesTags: ['Plans'],
    }),
    // 读取计划、审批历史、冻结概要与后端允许的操作。
    plan: builder.query<PlanDetail, string>({
      query: (id) => ({ url: path + '/' + id }),
    }),
    // 分页读取冻结计划成员及已产生的学习结果。
    planMembers: builder.query<Page<PlanMember>, { id: string; page: number }>({
      query: ({ id, page }) => ({ url: path + '/' + id + '/members', params: { page } }),
      providesTags: ['Plans', 'Employees'],
    }),
    // 用名称和培训模式初始化草稿，课程、时间和选人随后保存。
    createPlan: builder.mutation<PlanDetail, { name: string; mode: PlanMode }>({
      query: (data) => ({ url: path, method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    // 按修订保存完整草稿，快速培训与阶段培养使用各自字段。
    savePlanDraft: builder.mutation<PlanDetail, { id: string; draft: Draft }>({
      query: ({ id, draft }) => ({ url: path + '/' + id + '/draft', method: 'PUT', data: draft }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    // 查询授权范围内的员工。revision 参与查询缓存键，HTTP 只发送接口定义的筛选字段。
    planEmployeeOptions: builder.query<Page<Employee>, OptionQuery & EmployeeSelectionFilter & { planId?: string; revision?: number }>({
      query: ({ planId, page, pageSize, deptId, positionId, keyword, status }) =>
        ({ url: path + '/employee-options', params: { planId, page, pageSize, deptId, positionId, keyword, status } }),
      providesTags: ['Employees', 'Users', 'Departments', 'Positions', 'RoleGrants'],
    }),
    // 读取选人可用的部门树和岗位选项。
    planEmployeeFilters: builder.query<EmployeeFilters, void>({
      query: () => ({ url: path + '/employee-filters' }),
      providesTags: ['Employees', 'Departments', 'Positions', 'RoleGrants'],
    }),
    // 分页查找当前用户可以接管的失权计划。
    planTransferCandidates: builder.query<Page<PlanSummary>, { page: number; keyword?: string }>({
      query: (params) => ({ url: path + '/transfer-candidates', params }),
      providesTags: ['Plans', 'Employees', 'Users', 'RoleGrants'],
    }),
    // 搜索可接任的账号。修订用于隔离新版计划的候选缓存。
    planOwnerOptions: builder.query<Page<{ id: string; displayName: string }>, { id: string; page: number; revision: number; keyword?: string }>({
      query: ({ id, page, keyword }) => ({ url: path + '/' + id + '/owner-options', params: { page, keyword } }),
      providesTags: ['Plans', 'Employees', 'Users', 'RoleGrants'],
    }),
    // 提交目标负责人、计划修订和接管原因。
    transferPlanOwner: builder.mutation<PlanDetail, { id: string; revision: number; newOwnerId: string; reason: string }>({
      query: ({ id, ...data }) => ({ url: path + '/' + id + '/transfer-owner', method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    // 以当前修订和原因取消允许取消的计划，并刷新相关作业。
    cancelTrainingPlan: builder.mutation<PlanDetail, { id: string; revision: number; reason: string }>({
      query: ({ id, ...data }) => ({ url: path + '/' + id + '/cancel', method: 'POST', data }),
      invalidatesTags: ['Plans', 'PublishJob'],
    }),
    // 按计划或关键词分页查询可调整导师的成员。
    mentorAssignments: builder.query<Page<MentorAssignment>, { page: number; planId?: string; keyword?: string }>({
      query: (params) => ({ url: path + '/mentor-assignments', params }),
      providesTags: ['Plans', 'Learning', 'Employees', 'RoleGrants'],
    }),
    // 查询指定成员当前可选的替换导师，名单按后端授权返回。
    replacementMentors: builder.query<Page<{ id: string; displayName: string }>, OptionQuery & { planId: string; memberId: string }>({
      query: ({ planId, memberId, ...params }) => ({ url: path + '/' + planId + '/members/' + memberId + '/mentor-options', params }),
      providesTags: ['Plans', 'Learning', 'Employees', 'Users', 'RoleGrants'],
    }),
    // 按成员与计划修订替换实践导师，并记录原因。
    reassignMentor: builder.mutation<{ id: string; memberId: string; revision: number; mentorUserId: string },
      { planId: string; memberId: string; revision: number; mentorUserId: string; reason: string }>({
      query: ({ planId, memberId, ...data }) => ({ url: path + '/' + planId + '/members/' + memberId + '/reassign-mentor', method: 'POST', data }),
      invalidatesTags: ['Plans', 'Learning'],
    }),
    // 搜索当前计划可引用的已发布定义，按计划模式返回候选。
    planDefinitionOptions: builder.query<Page<Definition>, OptionQuery & { id: string }>({
      query: ({ id, ...params }) => ({ url: path + '/' + id + '/definition-options', params }),
      providesTags: ['Courses', 'CourseVersion', 'Templates'],
    }),
    // 搜索快速培训可引用的已发布课程版本。
    quickCourseOptions: builder.query<Page<Definition>, OptionQuery>({
      query: (params) => ({ url: path + '/quick-course-options', params }),
      providesTags: ['Courses', 'CourseVersion'],
    }),
    // 按用途读取审批人或导师候选，修订仅用于区分本地缓存。
    planAssigneeOptions: builder.query<Page<{ id: string; displayName: string }>,
      OptionQuery & { id: string; kind: 'APPROVER' | 'MENTOR'; revision: number }>({
      query: ({ id, kind, keyword, page, pageSize }) => ({
        url: path + '/' + id + '/assignee-options', params: { kind, keyword, page, pageSize },
      }),
      providesTags: ['Users', 'Roles', 'RoleGrants', 'Departments'],
    }),
    // 按计划修订和筛选计算预览，返回有效期、名单人数及样本。
    previewSelection: builder.mutation<SelectionPreview, { planId: string; revision: number; selection: PlanSelection }>({
      query: (data) => ({ url: '/api/v1/employees/selection-preview', method: 'POST', data }),
    }),
    // 带上计划修订和有效的名单预览提交审核，后端重算名单。
    submitPlan: builder.mutation<PlanDetail, { id: string; revision: number; previewId: string }>({
      query: ({ id, ...data }) => ({ url: path + '/' + id + '/submit', method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    // 按范围、关键词和待审或历史分组分页读取计划审批记录。
    planApprovals: builder.query<Page<PlanSummary>, { page: number; group: 'PENDING' | 'HISTORY'; keyword?: string; planId?: string; deptId?: string }>({
      query: (params) => ({ url: '/api/v1/plan-approvals', params }),
      providesTags: ['Plans'],
    }),
    // 以当前计划修订通过、驳回或撤回审批，按动作填写原因。
    decidePlan: builder.mutation<PlanDetail, { id: string; revision: number; action: 'approve' | 'reject' | 'withdraw'; reason?: string }>({
      query: ({ id, action, ...data }) => ({ url: path + '/' + id + '/' + action, method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    // 带预览时直接下发快速计划，否则发布已批准计划，成功返回异步作业回执。
    publishTrainingPlan: builder.mutation<PublishReceipt, { id: string; revision: number; previewId?: string; key: string }>({
      query: ({ id, key, ...data }) => ({ url: path + '/' + id + (data.previewId ? '/direct-publish' : '/publish'),
        method: 'POST', headers: { 'Idempotency-Key': key }, data }),
      invalidatesTags: (_result, error) => error ? [] : ['Plans'],
    }),
    // 读取下发状态、执行轮次、计数及可用命令。
    publishJob: builder.query<PublishJob, string>({
      query: (id) => ({ url: '/api/v1/jobs/' + id }),
      providesTags: (_result, _error, id) => [{ type: 'PublishJob', id }],
    }),
    // 可按计划和状态分页读取发布作业。
    publishJobs: builder.query<Page<PublishJob>, { page: number; status?: string; planId?: string }>({
      query: (params) => ({ url: '/api/v1/jobs', params }),
      providesTags: ['Plans', { type: 'PublishJob', id: 'LIST' }],
    }),
    // 分页读取成员级执行检查点。jobStatus 仅参与缓存键，以便终态重新读取。
    publishJobItems: builder.query<Page<JobItem>, { id: string; page: number; status?: 'SUCCEEDED' | 'FAILED'; jobStatus?: string }>({
      query: ({ id, page, status }) => ({ url: '/api/v1/jobs/' + id + '/items', params: { page, status } }),
      providesTags: (_result, _error, { id }) => [{ type: 'PublishJob', id }],
    }),
    // 逐条按预期轮次申请重试，返回受理、原请求重放或拒绝结果。
    batchRetryPublishJobs: builder.mutation<{ items: BatchRetryResult[] }, { items: RetryItem[]; key: string }>({
      query: ({ items, key }) => ({ url: '/api/v1/jobs/batch-retry', method: 'POST', data: { items },
        headers: { 'Idempotency-Key': key } }),
      // 若响应中断，已提交的条目仍可能成功，刷新作业事实并允许用原键核对。
      invalidatesTags: (_result, _error, { items }) => ['Plans', ...items.map(({ jobId }) => ({ type: 'PublishJob' as const, id: jobId }))],
    }),
    // 用原轮次和幂等键重试单个作业，成功后刷新作业和计划。
    retryPublishJob: builder.mutation<Pick<PublishJob, 'id' | 'attempt' | 'status'>, { id: string; expectedAttempt: number; key: string }>({
      query: ({ id, key, expectedAttempt }) => ({ url: '/api/v1/jobs/' + id + '/retry', method: 'POST',
        headers: { 'Idempotency-Key': key }, data: { expectedAttempt } }),
      invalidatesTags: (_result, error, { id }) => error ? [] : ['Plans', { type: 'PublishJob', id }],
    }),
  }),
});

export const {
  usePlansQuery, useLazyPlanQuery, usePlanMembersQuery, useCreatePlanMutation, useSavePlanDraftMutation, useLazyPlanEmployeeOptionsQuery,
  usePlanDefinitionOptionsQuery, usePreviewSelectionMutation, useQuickCourseOptionsQuery,
  useSubmitPlanMutation, usePlanApprovalsQuery, useDecidePlanMutation,
  usePublishTrainingPlanMutation, usePublishJobQuery, useRetryPublishJobMutation,
  usePublishJobsQuery, usePublishJobItemsQuery, useBatchRetryPublishJobsMutation,
  usePlanAssigneeOptionsQuery,
  usePlanEmployeeFiltersQuery, usePlanTransferCandidatesQuery, usePlanOwnerOptionsQuery, useTransferPlanOwnerMutation,
  useCancelTrainingPlanMutation, useMentorAssignmentsQuery, useReplacementMentorsQuery, useReassignMentorMutation,
} = planApi;
export const usePublishJobState = planApi.endpoints.publishJob.useQueryState;
