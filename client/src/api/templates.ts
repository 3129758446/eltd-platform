// 维护培养模板、版本草稿与发布接口，供界面及自动保存中间件调用。
import { eltdApi } from './index';
import { readAllPages } from './pagination';
import type { Position } from './organization';
import type { ListQuery, Page, Status } from './types';

// 模板的基础表单字段。
export type TemplateFields = { name: string; positionId: string | null; description: string };
// 稳定 ID 对应一项任务。阅读引用课程版本，实践使用说明及验收条件。
export type TaskDefinition = { id: string; title: string; sortOrder: number } & (
  { type: 'READ'; courseVersionId: string } |
  { type: 'PRACTICE'; instructions: string; acceptanceCriteria: string }
);
// 阶段及其有序的必修任务。
export type TemplateStage = { id: string; title: string; sortOrder: number; suggestedDays: number | null; tasks: TaskDefinition[] };
type VersionSummary = TemplateFields & {
  id: string; templateId: string; versionNo: number; revision: number; status: 'DRAFT' | 'PUBLISHED';
};
// 模板版本的完整快照，versionNo 用于展示，revision 用于写入校验。
export type TemplateVersion = VersionSummary & { stages: TemplateStage[] };
// 列表摘要及新建计划可用性，包含失效资源引用。
type TemplateSummary = Pick<TemplateFields, 'name' | 'positionId'> & {
  id: string; status: Status; usableForNewPlan: boolean; unavailableResourceVersionIds: string[];
};
// 新建、复制或导入后的模板与版本定位信息。
type Created = { templateId: string; versionId: string; revision: number };
type CourseOption = { id: string; title: string; versionNo: number };
type PositionOption = Pick<Position, 'id' | 'name' | 'status'>;
// 包含修订及完整阶段顺序的保存请求体。
type Draft = TemplateFields & { revision: number; stages: TemplateStage[] };
const path = '/api/v1/templates';
const versions = '/api/v1/template-versions';

export const templatesApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    // 按岗位、状态和关键词分页读取模板及是否可以用于新计划。
    templates: builder.query<Page<TemplateSummary>, ListQuery & { positionId?: string }>({
      query: (params) => ({ url: path, params }),
      providesTags: ['Templates', 'Courses', 'CourseVersion'],
    }),
    // 分页列出指定模板的历史版本与发布状态。
    templateVersions: builder.query<Page<VersionSummary>, { id: string; page: number }>({
      query: ({ id, page }) => ({ url: path + '/' + id + '/versions', params: { page } }),
      providesTags: ['Templates'],
    }),
    // 按版本 ID 读取完整阶段和任务，供编辑器或只读页使用。
    templateVersion: builder.query<TemplateVersion, string>({
      query: (id) => ({ url: versions + '/' + id }),
      providesTags: (_result, _error, id) => [{ type: 'TemplateVersion', id }],
    }),
    // 搜索模板可引用的课程版本，返回至多 50 条候选。
    templateCourseOptions: builder.query<Page<CourseOption>, string>({
      query: (keyword) => ({ url: path + '/course-options', params: { keyword: keyword || undefined, pageSize: 50 } }),
      providesTags: ['Courses', 'CourseVersion'],
    }),
    // 逐页读取模板表单使用的岗位候选。
    templatePositionOptions: builder.query<PositionOption[], void>({
      queryFn: (_arg, _api, _extra, request) => readAllPages<PositionOption>((page) =>
        request({ url: path + '/position-options', params: { page, pageSize: 100 } })),
      providesTags: ['Positions'],
    }),
    // 使用基本字段创建模板，返回初始版本和修订。
    createTemplate: builder.mutation<Created, TemplateFields>({
      query: (data) => ({ url: path, method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Templates'],
    }),
    // 以表单内容创建独立草稿，用于保留旧版本的冲突编辑。
    importTemplateDraft: builder.mutation<Created, Omit<Draft, 'revision'>>({
      query: (data) => ({ url: path + '/draft-import', method: 'POST', data }),
      invalidatesTags: (_result, error) => error ? [] : ['Templates'],
    }),
    // 复制指定模板版本内容到新草稿，返回新的版本 ID。
    copyTemplateVersion: builder.mutation<Created, { templateId: string; sourceVersionId: string }>({
      query: ({ templateId, sourceVersionId }) => ({
        url: path + '/' + templateId + '/versions', method: 'POST', data: { sourceVersionId },
      }),
      invalidatesTags: (_result, error) => error ? [] : ['Templates'],
    }),
    // 使用修订保存全部模板字段、阶段顺序和任务结构。
    saveTemplateDraft: builder.mutation<TemplateVersion, { id: string; draft: Draft }>({
      query: ({ id, draft }) => ({ url: versions + '/' + id + '/draft', method: 'PUT', data: draft }),
      invalidatesTags: (_result, error, { id }) => error ? [] : ['Templates', { type: 'TemplateVersion', id }],
    }),
    // 按最新已保存修订发布模板，使列表、详情和审计重新读取。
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
