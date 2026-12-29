// 创建培训结果导出作业，并查询状态、下载引用和重试轮次。
import { eltdApi } from './index';
import type { AnalyticsMetric } from './analytics';
import type { Page } from './types';

// 创建导出时固定的统计范围和指标口径。
export type ResultExportFilter = { planId?: string; deptId?: string; metric: AnalyticsMetric };
// 导出作业受理回执，文件生成后才可下载。
type Receipt = { jobId: string; status: string; attempt: number };
// 导出作业概要，包含当前轮次、结果行数和下载有效期。
type ResultExport = { id: string; type: 'RESULT_EXPORT'; status: string; attempt: number; successCount: number;
  createdAt: string; finishedAt: string | null; expiresAt: string | null; failureReason: string | null; retryable: boolean };
// 导出详情，仅可访问有效文件时提供下载信息。
type Detail = ResultExport & { resultFileId: string | null; fileName: string | null };
const path = '/api/v1/jobs/result-export';

const api = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  // 提交当前统计筛选及幂等键，返回异步作业受理结果。
  createResultExport: builder.mutation<Receipt, { filter: ResultExportFilter; key: string }>({
    query: ({ filter, key }) => ({ url: path, method: 'POST', data: { filter }, headers: { 'Idempotency-Key': key } }),
    invalidatesTags: ['ResultExport'],
  }),
  // 按当前授权范围分页读取导出作业。
  resultExports: builder.query<Page<ResultExport>, { page: number }>({
    query: (params) => ({ url: path, params }),
    providesTags: ['ResultExport'],
  }),
  // 读取导出进度与有效期，结果可用时才返回文件 ID。
  resultExport: builder.query<Detail, string>({
    query: (id) => ({ url: path + '/' + id }),
    providesTags: (_result, _error, id) => [{ type: 'ResultExport', id }],
  }),
  // 以预期执行轮次申请重试，原筛选条件由服务端保留。
  retryResultExport: builder.mutation<Receipt, { id: string; expectedAttempt: number }>({
    query: ({ id, expectedAttempt }) => ({ url: path + '/' + id + '/retry', method: 'POST', data: { expectedAttempt } }),
    invalidatesTags: ['ResultExport'],
  }),
}) });

export const { useCreateResultExportMutation, useResultExportsQuery, useResultExportQuery, useRetryResultExportMutation } = api;
