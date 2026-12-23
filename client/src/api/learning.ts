import { eltdApi } from './index';
import type { Page } from './organization';
import type { PlanDetail } from './plans';

type Window = { serverNow: string; nextBoundaryAt: string | null };
type FileInfo = { id: string; originalName: string };
export type TaskSummary = { id: string; title: string; type: 'READ' | 'PRACTICE'; displayStatus: string; revision: number; allowedCommands: string[] };
export type LearnerPlan = { id: string; name: string; status: 'ACTIVE' | 'CLOSED'; startAt: string; dueAt: string; reviewUntil: string;
  outcome: 'GRADUATED' | 'NOT_GRADUATED' | null; completedCount: number; totalCount: number };
type LearnerPlanPage = Page<LearnerPlan> & Window & {
  nextTask: Pick<TaskSummary, 'id' | 'title' | 'type'> & { planId: string; planName: string; dueAt: string; dueSoon: boolean } | null;
};
type Plan = LearnerPlan & Window & { stages: { order: number; title: string; completedCount: number; totalCount: number; tasks: TaskSummary[] }[] };
type Task = TaskSummary & Window & { planId: string; lockedReason: string | null; completedCount: number; totalCount: number;
  resource: { title: string; content: string; files: FileInfo[] } | null; practice: { instructions: string; acceptanceCriteria: string } | null };
export type Submission = Window & { id: string; taskId: string; attemptNo: number; content: string; attachment: FileInfo | null;
  review: { decision: 'APPROVE' | 'RETURN'; reason: string | null; reviewedAt: string } | null; taskRevision: number;
  context: { employeeName: string; taskTitle: string; instructions: string | null; acceptanceCriteria: string | null };
  displayStatus: string; allowedCommands: string[]; submittedAt: string };
export type ReviewGroup = 'PENDING' | 'EXPIRED' | 'APPROVED' | 'RETURNED' | 'HISTORY';
type ReviewPlanOption = { id: string; name: string };
type ReviewRow = Window & { submissionId: string; employeeName: string; taskTitle: string; submittedAt: string; group: ReviewGroup };
const root = '/api/v1';
const taskPath = root + '/me/learning-tasks/';
const plans = root + '/me/training-plans';
const submissions = root + '/submissions/';

const learningApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    learnerPlans: builder.query<LearnerPlanPage, { page: number }>({
      query: (params) => ({ url: plans, params }),
      providesTags: ['Learning'],
    }),
    learnerPlan: builder.query<Plan, string>({
      query: (id) => ({ url: plans + '/' + id }),
      providesTags: ['Learning'],
    }),
    learnerTask: builder.query<Task, string>({
      query: (id) => ({ url: taskPath + id }),
      providesTags: ['Learning'],
    }),
    learnerSubmissions: builder.query<Page<Submission>, { id: string; page: number }>({
      query: ({ id, page }) => ({ url: taskPath + id + '/submissions', params: { page } }),
      providesTags: ['Learning'],
    }),
    changeLearningTask: builder.mutation<Task, { id: string; revision: number; action: 'start' | 'complete'; key?: string }>({
      query: ({ id, action, revision, key }) => ({ url: taskPath + id + '/' + action, method: 'POST', data: { revision },
        ...(key ? { headers: { 'Idempotency-Key': key } } : {}) }),
      invalidatesTags: (_result, error) => error ? [] : ['Learning', 'Plans'],
    }),
    submitPractice: builder.mutation<Submission, { id: string; revision: number; content: string; attachmentId?: string; key: string }>({
      query: ({ id, key, ...data }) => ({ url: taskPath + id + '/submissions', method: 'POST', data, headers: { 'Idempotency-Key': key } }),
      invalidatesTags: (_result, error) => error ? [] : ['Learning'],
    }),
    reviewQueue: builder.query<Page<ReviewRow>, { page: number; group: ReviewGroup; planId?: string; deptId?: string }>({
      query: (params) => ({ url: root + '/reviews', params }),
      providesTags: ['Learning'],
    }),
    reviewPlanOptions: builder.query<Page<ReviewPlanOption>, { page: number; pageSize: number; keyword?: string }>({
      query: (params) => ({ url: root + '/reviews/plan-options', params }),
      providesTags: ['Learning'],
    }),
    practiceSubmission: builder.query<Submission, string>({
      query: (id) => ({ url: submissions + id }),
      providesTags: ['Learning'],
    }),
    decidePractice: builder.mutation<Submission, { id: string; revision: number; decision: 'APPROVE' | 'RETURN'; reason?: string | null }>({
      query: ({ id, ...data }) => ({ url: submissions + id + '/review', method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Learning', 'Plans'],
    }),
    uploadPractice: builder.mutation<FileInfo, File>({
      query: (file) => {
        const data = new FormData();
        data.append('purpose', 'PRACTICE_ATTACHMENT');
        data.append('file', file);
        return { url: root + '/files', method: 'POST', data };
      },
    }),
    closeTrainingPlan: builder.mutation<PlanDetail, { id: string; revision: number }>({
      query: ({ id, revision }) => ({ url: root + '/training-plans/' + id + '/close', method: 'POST', data: { revision } }),
      invalidatesTags: (_result, error) => error ? [] : ['Learning', 'Plans'],
    }),
  }),
});

export const {
  useLearnerPlansQuery, useLearnerPlanQuery, useLearnerTaskQuery, useLearnerSubmissionsQuery, useChangeLearningTaskMutation,
  useSubmitPracticeMutation, useReviewQueueQuery, useReviewPlanOptionsQuery, usePracticeSubmissionQuery, useDecidePracticeMutation, useUploadPracticeMutation,
  useCloseTrainingPlanMutation,
} = learningApi;
