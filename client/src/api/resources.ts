// 管理培训资源分类、课程、版本草稿及发布状态。
import { eltdApi } from './index';
import { readAllPages } from './pagination';
import type { ListQuery, Page, Status } from './types';

// 课程分类及启停状态。
export type CourseCategory = { id: string; name: string; status: Status };
// 课程基础信息，与版本正文分开维护。
export type Course = { id: string; title: string; categoryId: string; status: Status };
// 版本列表摘要，版本号用于展示，revision 用于校验并发修改。
export type VersionSummary = {
  id: string; courseId: string; versionNo: number; revision: number; title: string;
  status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED'; publishedAt: string | null; unpublishedAt: string | null;
};
// 课程正文及附件清单，contentBlockedAt 表示内容受限时间。
export type CourseVersion = VersionSummary & {
  summary: string; content: string; estimatedMinutes: number; fileIds: string[]; contentBlockedAt: string | null;
};
// 保存课程草稿所需的版本修订及可编辑字段。
export type CourseDraft = Pick<CourseVersion, 'revision' | 'title' | 'summary' | 'content' | 'estimatedMinutes' | 'fileIds'>;
// 发布和下架命令，仅下架需要填写原因。
type PublicationCommand = { id: string; courseId: string; revision: number } &
  ({ action: 'publish' } | { action: 'unpublish'; reason: string });
type CategoryEdit = Partial<Pick<CourseCategory, 'name' | 'status'>>;
const path = '/api/v1/course-categories';
const coursesPath = '/api/v1/courses';
const versionsPath = '/api/v1/course-versions';

const resourceApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    // 按状态和关键词分页读取课程分类。
    courseCategories: builder.query<Page<CourseCategory>, ListQuery>({
      query: (params) => ({ url: path, params }),
      providesTags: ['CourseCategories'],
    }),
    // 逐页汇总分类，用于课程表单和发布前启用状态检查。
    categoryOptions: builder.query<CourseCategory[], void>({
      queryFn: (_arg, _api, _extra, request) => readAllPages<CourseCategory>((page) =>
        request({ url: path, params: { page, pageSize: 100 } })),
      providesTags: ['CourseCategories'],
    }),
    // 创建分类只提交名称；修改请求按分类 ID 更新名称或状态。
    saveCourseCategory: builder.mutation<CourseCategory, { name: string } | ({ id: string } & CategoryEdit)>({
      query: (request) => {
        if ('id' in request) {
          const { id, ...data } = request;
          return { url: path + '/' + id, method: 'PATCH', data };
        }
        return { url: path, method: 'POST', data: request };
      },
      invalidatesTags: (_result, error) => error ? [] : ['CourseCategories'],
    }),
    // 按分类、状态及关键词查询课程列表。
    courses: builder.query<Page<Course>, ListQuery & { categoryId?: string }>({
      query: (params) => ({ url: coursesPath, params }),
      providesTags: ['Courses'],
    }),
    // 读取课程基础信息及状态，供版本页检查归属和发布资格。
    course: builder.query<Course, string>({
      query: (id) => ({ url: coursesPath + '/' + id }),
      providesTags: ['Courses'],
    }),
    // 创建或更新课程基础字段，课程版本由独立接口管理。
    saveCourse: builder.mutation<Course, { title: string; categoryId: string } | ({ id: string } & Partial<Omit<Course, 'id'>>)>({
      query: (request) => {
        if ('id' in request) {
          const { id, ...data } = request;
          return { url: coursesPath + '/' + id, method: 'PATCH', data };
        }
        return { url: coursesPath, method: 'POST', data: request };
      },
      invalidatesTags: (_result, error) => error ? [] : ['Courses'],
    }),
    // 按课程 ID 分页读取版本摘要，缓存按课程隔离。
    courseVersions: builder.query<Page<VersionSummary>, { courseId: string; page: number; pageSize: number }>({
      query: ({ courseId, ...params }) => ({ url: coursesPath + '/' + courseId + '/versions', params }),
      providesTags: (_result, _error, { courseId }) => [{ type: 'CourseVersion', id: courseId }],
    }),
    // 读取指定版本正文、附件及内容限制状态。
    courseVersion: builder.query<CourseVersion, string>({
      query: (id) => ({ url: versionsPath + '/' + id }),
      providesTags: (_result, _error, id) => [{ type: 'CourseVersion', id }],
    }),
    // 在指定课程下新建版本草稿，可从同课程已有版本复制。
    createCourseVersion: builder.mutation<CourseVersion, { courseId: string; sourceVersionId?: string }>({
      query: ({ courseId, ...data }) => ({ url: coursesPath + '/' + courseId + '/versions', method: 'POST', data }),
      invalidatesTags: (_result, error, { courseId }) => error ? [] : [{ type: 'CourseVersion', id: courseId }],
    }),
    // 用当前修订保存正文、预计时长和附件 ID。
    saveCourseDraft: builder.mutation<CourseVersion, { id: string; courseId: string; draft: CourseDraft }>({
      query: ({ id, draft }) => ({ url: versionsPath + '/' + id + '/draft', method: 'PUT', data: draft }),
      invalidatesTags: (_result, error, { id, courseId }) => error
        ? [] : [{ type: 'CourseVersion', id }, { type: 'CourseVersion', id: courseId }],
    }),
    // 按当前修订发布或下架课程版本。下架需要原因。
    changeCoursePublication: builder.mutation<CourseVersion, PublicationCommand>({
      query: (command) => ({
        url: versionsPath + '/' + command.id + '/' + command.action,
        method: 'POST',
        data: command.action === 'unpublish'
          ? { revision: command.revision, reason: command.reason } : { revision: command.revision },
      }),
      invalidatesTags: (_result, error, { id, courseId }) => error
        ? [] : [{ type: 'CourseVersion', id }, { type: 'CourseVersion', id: courseId }, 'AuditLogs'],
    }),
  }),
});

export const {
  useCourseCategoriesQuery, useCategoryOptionsQuery, useSaveCourseCategoryMutation, useCoursesQuery, useCourseQuery,
  useSaveCourseMutation, useCourseVersionsQuery, useLazyCourseVersionQuery, useCreateCourseVersionMutation, useSaveCourseDraftMutation,
  useChangeCoursePublicationMutation,
} = resourceApi;
