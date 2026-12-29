// 提供员工学习、实践提交和导师审核接口，返回状态、修订及操作边界。
import { eltdApi } from './index';
import type { FileInfo } from './files';
import type { Page } from './types';
import type { PlanDetail } from './plans';

// 服务端时间及下一次状态边界。页面据此安排刷新以吸收本地时钟差。
type Window = { serverNow: string; nextBoundaryAt: string | null };
// 任务状态、修订与服务端允许的操作。
type TaskSummary = { id: string; title: string; type: 'READ' | 'PRACTICE'; displayStatus: string; revision: number; allowedCommands: string[] };
// 本人可见的培训计划进度和结业结果。
export type LearnerPlan = { id: string; name: string; status: 'ACTIVE' | 'CLOSED'; startAt: string; dueAt: string; reviewUntil: string;
  outcome: 'GRADUATED' | 'NOT_GRADUATED' | null; completedCount: number; totalCount: number };
// 计划分页、状态边界及下一项推荐任务。
type LearnerPlanPage = Page<LearnerPlan> & Window & {
  nextTask: Pick<TaskSummary, 'id' | 'title' | 'type'> & { planId: string; planName: string; dueAt: string; dueSoon: boolean } | null;
};
type Plan = LearnerPlan & Window & { stages: { order: number; title: string; completedCount: number; totalCount: number; tasks: TaskSummary[] }[] };
type Task = TaskSummary & Window & { planId: string; lockedReason: string | null; completedCount: number; totalCount: number;
  resource: { title: string; content: string; files: FileInfo[] } | null; practice: { instructions: string; acceptanceCriteria: string } | null };
// 一次实践的提交快照、审核结果及当前可执行命令。
export type Submission = Window & { id: string; taskId: string; attemptNo: number; content: string; attachment: FileInfo | null;
  review: { decision: 'APPROVE' | 'RETURN'; reason: string | null; reviewedAt: string } | null; taskRevision: number;
  context: { employeeName: string; taskTitle: string; instructions: string | null; acceptanceCriteria: string | null };
  displayStatus: string; allowedCommands: string[]; submittedAt: string };
// 导师审核列表的分组筛选。
export type ReviewGroup = 'PENDING' | 'EXPIRED' | 'APPROVED' | 'RETURNED' | 'HISTORY';
type ReviewPlanOption = { id: string; name: string };
type ReviewRow = Window & { submissionId: string; employeeName: string; taskTitle: string; submittedAt: string; group: ReviewGroup };
const root = '/api/v1';
const taskPath = root + '/me/learning-tasks/';
const plans = root + '/me/training-plans';
const submissions = root + '/submissions/';

const learningApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    // 分页读取本人培训，并返回当前推荐任务及服务端下一次状态变化时间。
    learnerPlans: builder.query<LearnerPlanPage, { page: number }>({
      query: (params) => ({ url: plans, params }),
      providesTags: ['Learning'],
    }),
    // 获取本人指定计划的阶段、任务与完成进度。
    learnerPlan: builder.query<Plan, string>({
      query: (id) => ({ url: plans + '/' + id }),
      providesTags: ['Learning'],
    }),
    // 获取本人任务内容、可执行操作及锁定原因。
    learnerTask: builder.query<Task, string>({
      query: (id) => ({ url: taskPath + id }),
      providesTags: ['Learning'],
    }),
    // 分页读取本人的实践提交历史及每次审核结果。
    learnerSubmissions: builder.query<Page<Submission>, { id: string; page: number }>({
      query: ({ id, page }) => ({ url: taskPath + id + '/submissions', params: { page } }),
      providesTags: ['Learning'],
    }),
    // 使用任务修订开始或完成学习任务。调用方可提供完成命令的幂等键。
    changeLearningTask: builder.mutation<Task, { id: string; revision: number; action: 'start' | 'complete'; key?: string }>({
      query: ({ id, action, revision, key }) => ({ url: taskPath + id + '/' + action, method: 'POST', data: { revision },
        ...(key ? { headers: { 'Idempotency-Key': key } } : {}) }),
      invalidatesTags: (_result, error) => error ? [] : ['Learning', 'Plans'],
    }),
    // 使用任务修订和幂等键提交实践正文及可选附件 ID。
    submitPractice: builder.mutation<Submission, { id: string; revision: number; content: string; attachmentId?: string; key: string }>({
      query: ({ id, key, ...data }) => ({ url: taskPath + id + '/submissions', method: 'POST', data, headers: { 'Idempotency-Key': key } }),
      invalidatesTags: (_result, error) => error ? [] : ['Learning'],
    }),
    // 按计划、部门和审核分组读取当前导师可见的待办或历史。
    reviewQueue: builder.query<Page<ReviewRow>, { page: number; group: ReviewGroup; planId?: string; deptId?: string }>({
      query: (params) => ({ url: root + '/reviews', params }),
      providesTags: ['Learning'],
    }),
    // 搜索当前审核范围内的计划，以便筛选审核队列。
    reviewPlanOptions: builder.query<Page<ReviewPlanOption>, { page: number; pageSize: number; keyword?: string }>({
      query: (params) => ({ url: root + '/reviews/plan-options', params }),
      providesTags: ['Learning'],
    }),
    // 读取单次实践证据和审核窗口，由后端决定当前操作权限。
    practiceSubmission: builder.query<Submission, string>({
      query: (id) => ({ url: submissions + id }),
      providesTags: ['Learning'],
    }),
    // 使用任务修订通过或退回提交，退回原因随命令提交。
    decidePractice: builder.mutation<Submission, { id: string; revision: number; decision: 'APPROVE' | 'RETURN'; reason?: string | null }>({
      query: ({ id, ...data }) => ({ url: submissions + id + '/review', method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Learning', 'Plans'],
    }),
    // 根据计划修订关闭培训并归档结果，使计划与学习查询重新读取。
    closeTrainingPlan: builder.mutation<PlanDetail, { id: string; revision: number }>({
      query: ({ id, revision }) => ({ url: root + '/training-plans/' + id + '/close', method: 'POST', data: { revision } }),
      invalidatesTags: (_result, error) => error ? [] : ['Learning', 'Plans'],
    }),
  }),
});

export const {
  useLearnerPlansQuery, useLearnerPlanQuery, useLearnerTaskQuery, useLearnerSubmissionsQuery, useChangeLearningTaskMutation,
  useSubmitPracticeMutation, useReviewQueueQuery, useReviewPlanOptionsQuery, usePracticeSubmissionQuery, useDecidePracticeMutation,
  useCloseTrainingPlanMutation,
} = learningApi;
