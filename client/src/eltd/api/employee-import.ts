import { eltdApi } from './index';
import type { Page } from './organization';

type Receipt = { jobId: string; status: string; attempt: number };
type ImportJob = { id: string; type: 'EMPLOYEE_IMPORT'; requesterName: string; fileName: string; status: string; attempt: number;
  expectedCount: number | null; successCount: number; failedCount: number; failureReason: string | null;
  createdAt: string; finishedAt: string | null; retryable: boolean };
type ImportDetail = ImportJob & { errorFileId: string | null };
const path = '/api/v1/jobs/employee-import';

const api = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  uploadEmployeeWorkbook: builder.mutation<{ id: string }, File>({
    query: (file) => {
      const data = new FormData();
      data.append('purpose', 'EMPLOYEE_IMPORT');
      data.append('file', file);
      return { url: '/api/v1/files', method: 'POST', data };
    },
  }),
  downloadEmployeeTemplate: builder.mutation<null, void>({
    async queryFn(_arg, _api, _extra, request) {
      const result = await request({ url: path + '/template', responseType: 'blob' });
      if (result.error) return { error: result.error };
      const url = URL.createObjectURL(result.data as Blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = '员工导入模板.xlsx';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { data: null };
    },
  }),
  createEmployeeImport: builder.mutation<Receipt, { fileId: string; key: string }>({
    query: ({ fileId, key }) => ({ url: path, method: 'POST', data: { fileId }, headers: { 'Idempotency-Key': key } }),
    invalidatesTags: ['EmployeeImport'],
  }),
  employeeImports: builder.query<Page<ImportJob>, { page: number }>({
    query: (params) => ({ url: path, params }),
    providesTags: ['EmployeeImport'],
  }),
  employeeImport: builder.query<ImportDetail, string>({
    query: (id) => ({ url: path + '/' + id }),
    providesTags: (_result, _error, id) => [{ type: 'EmployeeImport', id }],
  }),
  retryEmployeeImport: builder.mutation<Receipt, { id: string; expectedAttempt: number }>({
    query: ({ id, expectedAttempt }) => ({ url: path + '/' + id + '/retry', method: 'POST', data: { expectedAttempt } }),
    invalidatesTags: ['EmployeeImport'],
  }),
}) });

export const { useUploadEmployeeWorkbookMutation, useDownloadEmployeeTemplateMutation, useCreateEmployeeImportMutation,
  useEmployeeImportsQuery, useEmployeeImportQuery, useRetryEmployeeImportMutation } = api;
