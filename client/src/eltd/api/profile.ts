import { eltdApi } from './index';
import type { LearnerPlan } from './learning';
import type { Page } from './organization';

type ProfileItem = { plan: LearnerPlan & { mode: 'QUICK' | 'PHASED' }; completedTags: string[]; evidenceTaskIds: string[]; recordedAt: string | null };
type ProfileTask = { id: string; title: string; type: 'READ' | 'PRACTICE'; status: string; completedAt: string | null;
  courseTitle: string | null; submissionCount: number };
type ProfileSubmission = { id: string; attemptNo: number; content: string; submittedAt: string; attachment: { id: string; originalName: string } | null;
  review: { reviewerId: string; reviewerName: string; decision: 'APPROVE' | 'RETURN'; reason: string | null; reviewedAt: string } | null };
type ProfilePage = { employeeId?: string; page: number };
const base = (employeeId?: string) => '/api/v1/' + (employeeId ? 'employees/' + employeeId : 'me') + '/training-profile';
const tags = ['Learning', 'Plans', 'Employees', 'RoleGrants'] as const;

const api = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  trainingProfile: builder.query<Page<ProfileItem> & { employeeId: string; employeeName: string }, ProfilePage>({
    query: ({ employeeId, page }) => ({ url: base(employeeId), params: { page } }),
    providesTags: tags,
    keepUnusedDataFor: 0,
  }),
  trainingProfileTasks: builder.query<Page<ProfileTask>, ProfilePage & { planId: string }>({
    query: ({ employeeId, planId, page }) => ({ url: base(employeeId) + '/plans/' + planId + '/tasks', params: { page } }),
    providesTags: tags,
    keepUnusedDataFor: 0,
  }),
  trainingProfileSubmissions: builder.query<Page<ProfileSubmission>, ProfilePage & { planId: string; taskId: string }>({
    query: ({ employeeId, planId, taskId, page }) => ({ url: base(employeeId) + '/plans/' + planId + '/tasks/' + taskId + '/submissions', params: { page } }),
    providesTags: tags,
    keepUnusedDataFor: 0,
  }),
}) });

export const { useTrainingProfileQuery, useTrainingProfileTasksQuery, useTrainingProfileSubmissionsQuery } = api;
