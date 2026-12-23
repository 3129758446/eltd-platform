import { eltdApi } from './index';
import type { ListQuery, Page, Status } from './organization';

export type CourseCategory = { id: string; name: string; status: Status };
export type Course = { id: string; title: string; categoryId: string; status: Status };
export type VersionSummary = {
  id: string; courseId: string; versionNo: number; revision: number; title: string;
  status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED'; publishedAt: string | null; unpublishedAt: string | null;
};
export type CourseVersion = VersionSummary & {
  summary: string; content: string; estimatedMinutes: number; fileIds: string[]; contentBlockedAt: string | null;
};
export type CourseDraft = Pick<CourseVersion, 'revision' | 'title' | 'summary' | 'content' | 'estimatedMinutes' | 'fileIds'>;
export type CourseAttachment = { id: string; originalName: string; mime: string; sizeBytes: number };
type PublicationCommand = { id: string; courseId: string; revision: number } &
  ({ action: 'publish' } | { action: 'unpublish'; reason: string });
type CategoryEdit = Partial<Pick<CourseCategory, 'name' | 'status'>>;
const path = '/api/v1/course-categories';
const coursesPath = '/api/v1/courses';
const versionsPath = '/api/v1/course-versions';

const resourceApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    courseCategories: builder.query<Page<CourseCategory>, ListQuery>({
      query: (params) => ({ url: path, params }),
      providesTags: ['CourseCategories'],
    }),
    categoryOptions: builder.query<CourseCategory[], void>({
      async queryFn(_arg, _api, _extra, request) {
        const categories: CourseCategory[] = [];
        for (let page = 1; ; page++) {
          const result = await request({ url: path, params: { page, pageSize: 100 } });
          if (result.error) return { error: result.error };
          const batch = result.data as Page<CourseCategory>;
          categories.push(...batch.items);
          if (!batch.items.length || categories.length >= batch.total) return { data: categories };
        }
      },
      providesTags: ['CourseCategories'],
    }),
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
    courses: builder.query<Page<Course>, ListQuery & { categoryId?: string }>({
      query: (params) => ({ url: coursesPath, params }),
      providesTags: ['Courses'],
    }),
    course: builder.query<Course, string>({
      query: (id) => ({ url: coursesPath + '/' + id }),
      providesTags: ['Courses'],
    }),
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
    courseVersions: builder.query<Page<VersionSummary>, { courseId: string; page: number; pageSize: number }>({
      query: ({ courseId, ...params }) => ({ url: coursesPath + '/' + courseId + '/versions', params }),
      providesTags: (_result, _error, { courseId }) => [{ type: 'CourseVersion', id: courseId }],
    }),
    courseVersion: builder.query<CourseVersion, string>({
      query: (id) => ({ url: versionsPath + '/' + id }),
      providesTags: (_result, _error, id) => [{ type: 'CourseVersion', id }],
    }),
    createCourseVersion: builder.mutation<CourseVersion, { courseId: string; sourceVersionId?: string }>({
      query: ({ courseId, ...data }) => ({ url: coursesPath + '/' + courseId + '/versions', method: 'POST', data }),
      invalidatesTags: (_result, error, { courseId }) => error ? [] : [{ type: 'CourseVersion', id: courseId }],
    }),
    saveCourseDraft: builder.mutation<CourseVersion, { id: string; courseId: string; draft: CourseDraft }>({
      query: ({ id, draft }) => ({ url: versionsPath + '/' + id + '/draft', method: 'PUT', data: draft }),
      invalidatesTags: (_result, error, { id, courseId }) => error
        ? [] : [{ type: 'CourseVersion', id }, { type: 'CourseVersion', id: courseId }],
    }),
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
    courseAttachment: builder.query<CourseAttachment, string>({
      query: (id) => ({ url: '/api/v1/files/' + id }),
    }),
    uploadCourseAttachment: builder.mutation<CourseAttachment, File>({
      query: (file) => {
        const data = new FormData();
        data.append('purpose', 'COURSE_RESOURCE');
        data.append('file', file);
        return { url: '/api/v1/files', method: 'POST', data };
      },
    }),
    downloadCourseAttachment: builder.mutation<null, { id: string; filename: string }>({
      async queryFn({ id, filename }, _api, _extra, request) {
        const result = await request({ url: '/api/v1/files/' + id + '/download', responseType: 'blob' });
        if (result.error) return { error: result.error };
        const url = URL.createObjectURL(result.data as Blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return { data: null };
      },
    }),
  }),
});

export const {
  useCourseCategoriesQuery, useCategoryOptionsQuery, useSaveCourseCategoryMutation, useCoursesQuery, useCourseQuery,
  useSaveCourseMutation, useCourseVersionsQuery, useLazyCourseVersionQuery, useCreateCourseVersionMutation, useSaveCourseDraftMutation,
  useChangeCoursePublicationMutation,
  useCourseAttachmentQuery, useUploadCourseAttachmentMutation, useDownloadCourseAttachmentMutation,
} = resourceApi;
