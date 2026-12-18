import { eltdApi } from './index';
import type { ListQuery, Page, Status } from './organization';

export type CourseCategory = { id: string; name: string; status: Status };
type CategoryEdit = Partial<Pick<CourseCategory, 'name' | 'status'>>;
const path = '/api/v1/course-categories';

const resourceApi = eltdApi.injectEndpoints({
  endpoints: (builder) => ({
    courseCategories: builder.query<Page<CourseCategory>, ListQuery>({
      query: (params) => ({ url: path, params }),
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
  }),
});

export const { useCourseCategoriesQuery, useSaveCourseCategoryMutation } = resourceApi;
