import { eltdApi } from './index';
import type { ListQuery, Page, Position, Status } from './organization';

export type TemplateFields = { name: string; positionId: string | null; description: string };
export type TaskDefinition = { id: string; title: string; sortOrder: number } & (
  { type: 'READ'; courseVersionId: string } |
  { type: 'PRACTICE'; instructions: string; acceptanceCriteria: string }
);
export type TemplateStage = { id: string; title: string; sortOrder: number; suggestedDays: number | null; tasks: TaskDefinition[] };
type VersionSummary = TemplateFields & {
  id: string; templateId: string; versionNo: number; revision: number; status: 'DRAFT' | 'PUBLISHED';
};
export type TemplateVersion = VersionSummary & { stages: TemplateStage[] };
type TemplateSummary = Pick<TemplateFields, 'name' | 'positionId'> & {
  id: string; status: Status; usableForNewPlan: boolean; unavailableResourceVersionIds: string[];
};
type Created = { templateId: string; versionId: string; revision: number };
type CourseOption = { id: string; title: string; versionNo: number };
type PositionOption = Pick<Position, 'id' | 'name' | 'status'>;
type Draft = TemplateFields & { revision: number; stages: TemplateStage[] };
const path = '/api/v1/templates';
const versions = '/api/v1/template-versions';

export const templatesApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    templates: builder.query<Page<TemplateSummary>, ListQuery & { positionId?: string }>({
      query: (params) => ({ url: path, params }),
      providesTags: ['Templates', 'Courses', 'CourseVersion'],
    }),
    templateVersions: builder.query<Page<VersionSummary>, { id: string; page: number }>({
      query: ({ id, page }) => ({ url: path + '/' + id + '/versions', params: { page } }),
      providesTags: ['Templates'],
    }),
    templateVersion: builder.query<TemplateVersion, string>({
      query: (id) => ({ url: versions + '/' + id }),
      providesTags: (_result, _error, id) => [{ type: 'TemplateVersion', id }],
    }),
    templateCourseOptions: builder.query<Page<CourseOption>, string>({
      query: (keyword) => ({ url: path + '/course-options', params: { keyword: keyword || undefined, pageSize: 50 } }),
      providesTags: ['Courses', 'CourseVersion'],
    }),
    templatePositionOptions: builder.query<PositionOption[], void>({
      async queryFn(_arg, _api, _extra, request) {
        const positions: PositionOption[] = [];
        for (let page = 1; ; page++) {
          const result = await request({ url: path + '/position-options', params: { page, pageSize: 100 } });
          if (result.error) return { error: result.error };
          const batch = result.data as Page<PositionOption>;
          positions.push(...batch.items);
          if (!batch.items.length || positions.length >= batch.total) return { data: positions };
        }
      },
      providesTags: ['Positions'],
    }),
    createTemplate: builder.mutation<Created, TemplateFields>({
      query: (data) => ({ url: path, method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Templates'],
    }),
    importTemplateDraft: builder.mutation<Created, Omit<Draft, 'revision'>>({
      query: (data) => ({ url: path + '/draft-import', method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Templates'],
    }),
    copyTemplateVersion: builder.mutation<Created, { templateId: string; sourceVersionId: string }>({
      query: ({ templateId, sourceVersionId }) => ({
        url: path + '/' + templateId + '/versions', method: 'POST', data: { sourceVersionId },
      }),
      invalidatesTags: (_result, error) => error ? [] : ['Templates'],
    }),
    saveTemplateDraft: builder.mutation<TemplateVersion, { id: string; draft: Draft }>({
      query: ({ id, draft }) => ({ url: versions + '/' + id + '/draft', method: 'PUT', data: draft }),
      invalidatesTags: (_result, error, { id }) => error ? [] : ['Templates', { type: 'TemplateVersion', id }],
    }),
    publishTemplate: builder.mutation<TemplateVersion, { id: string; revision: number }>({
      query: ({ id, revision }) => ({ url: versions + '/' + id + '/publish', method: 'POST', data: { revision } }),
      invalidatesTags: (_result, error, { id }) => error ? [] : ['Templates', { type: 'TemplateVersion', id }, 'AuditLogs'],
    }),
  }),
});

export const {
  useTemplatesQuery, useTemplateVersionsQuery, useLazyTemplateVersionQuery, useTemplateCourseOptionsQuery, useTemplatePositionOptionsQuery,
  useCreateTemplateMutation, useCopyTemplateVersionMutation, useImportTemplateDraftMutation,
} = templatesApi;
