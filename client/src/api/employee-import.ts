// 处理员工 Excel 导入的模板、文件上传、异步作业及失败报告引用。
import { eltdApi } from './index';
import { saveDownloadedFile } from './files';
import type { Page } from './types';

// 受理回执只确认作业和当前轮次，逐行结果需在详情读取。
type Receipt = { jobId: string; status: string; attempt: number };
// 当前导入轮次、计数和重试资格。
type ImportJob = { id: string; type: 'EMPLOYEE_IMPORT'; requesterName: string; fileName: string; status: string; attempt: number;
  expectedCount: number | null; successCount: number; failedCount: number; failureReason: string | null;
  createdAt: string; finishedAt: string | null; retryable: boolean };
// 作业详情。只有生成失败报告后才会返回可下载文件 ID。
type ImportDetail = ImportJob & { errorFileId: string | null };
const path = '/api/v1/jobs/employee-import';

const api = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  // 通过受保护接口读取 Excel 模板并触发浏览器下载。
  downloadEmployeeTemplate: builder.mutation<null, void>({
    async queryFn(_arg, _api, _extra, request) {
      const result = await request({ url: path + '/template', responseType: 'blob' });
      if (result.error) return { error: result.error };
      saveDownloadedFile(result.data as Blob, '员工导入模板.xlsx');
      return { data: null };
    },
  }),
  // 使用已上传文件 ID 创建作业。同一次提交重试时沿用幂等键。
  createEmployeeImport: builder.mutation<Receipt, { fileId: string; key: string }>({
    query: ({ fileId, key }) => ({ url: path, method: 'POST', data: { fileId }, headers: { 'Idempotency-Key': key } }),
    invalidatesTags: ['EmployeeImport'],
  }),
  // 分页读取授权范围内的导入作业与行数统计。
  employeeImports: builder.query<Page<ImportJob>, { page: number }>({
    query: (params) => ({ url: path, params }),
    providesTags: ['EmployeeImport'],
  }),
  // 读取当前轮次、处理行数、失败原因和可用的失败报告 ID。
  employeeImport: builder.query<ImportDetail, string>({
    query: (id) => ({ url: path + '/' + id }),
    providesTags: (_result, _error, id) => [{ type: 'EmployeeImport', id }],
  }),
  // 带上当前执行轮次重试失败作业，后端从已有检查点继续。
  retryEmployeeImport: builder.mutation<Receipt, { id: string; expectedAttempt: number }>({
    query: ({ id, expectedAttempt }) => ({ url: path + '/' + id + '/retry', method: 'POST', data: { expectedAttempt } }),
    invalidatesTags: ['EmployeeImport'],
  }),
}) });

export const { useDownloadEmployeeTemplateMutation, useCreateEmployeeImportMutation,
  useEmployeeImportsQuery, useEmployeeImportQuery, useRetryEmployeeImportMutation } = api;
