// 提供个人培训档案和授权员工的任务、提交证据查询。
import { eltdApi } from './index';
import type { FileInfo } from './files';
import type { LearnerPlan } from './learning';
import type { Page } from './types';

// 档案中的计划、已完成标签和可查看的任务证据。
type ProfileItem = { plan: LearnerPlan & { mode: 'QUICK' | 'PHASED' }; completedTags: string[]; evidenceTaskIds: string[]; recordedAt: string | null };
// 历史任务证据，从档案读取且不提供写入命令。
type ProfileTask = { id: string; title: string; type: 'READ' | 'PRACTICE'; status: string; completedAt: string | null;
  courseTitle: string | null; submissionCount: number };
// 已有实践提交及导师审核快照。
type ProfileSubmission = { id: string; attemptNo: number; content: string; submittedAt: string; attachment: FileInfo | null;
  review: { reviewerId: string; reviewerName: string; decision: 'APPROVE' | 'RETURN'; reason: string | null; reviewedAt: string } | null };
// 省略 employeeId 查询本人，指定该字段则走管理端授权。
type ProfilePage = { employeeId?: string; page: number };
const base = (employeeId?: string) => '/api/v1/' + (employeeId ? 'employees/' + employeeId : 'me') + '/training-profile';
const tags = ['Learning', 'Plans', 'Employees', 'RoleGrants'] as const;

// 打开档案或证据时重新读取当前授权范围内的数据。
export const profileQueryOptions = { refetchOnMountOrArgChange: true } as const;

const api = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  // 分页返回培训档案与员工显示信息。页面卸载后释放缓存以便重新授权。
  trainingProfile: builder.query<Page<ProfileItem> & { employeeId: string; employeeName: string }, ProfilePage>({
    query: ({ employeeId, page }) => ({ url: base(employeeId), params: { page } }),
    providesTags: tags,
    keepUnusedDataFor: 0,
  }),
  // 分页读取选定档案计划中的任务证据和完成时间。
  trainingProfileTasks: builder.query<Page<ProfileTask>, ProfilePage & { planId: string }>({
    query: ({ employeeId, planId, page }) => ({ url: base(employeeId) + '/plans/' + planId + '/tasks', params: { page } }),
    providesTags: tags,
    keepUnusedDataFor: 0,
  }),
  // 按计划与任务分页查询提交内容、附件及导师审核记录。
  trainingProfileSubmissions: builder.query<Page<ProfileSubmission>, ProfilePage & { planId: string; taskId: string }>({
    query: ({ employeeId, planId, taskId, page }) => ({ url: base(employeeId) + '/plans/' + planId + '/tasks/' + taskId + '/submissions', params: { page } }),
    providesTags: tags,
    keepUnusedDataFor: 0,
  }),
}) });

export const { useTrainingProfileQuery, useTrainingProfileTasksQuery, useTrainingProfileSubmissionsQuery } = api;
