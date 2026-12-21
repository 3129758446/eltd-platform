import { eltdApi } from './index';
import type { AnalyticsMetric } from './analytics';
import type { Page } from './organization';

export type ResultExportFilter = { planId?: string; deptId?: string; metric: AnalyticsMetric };
type Receipt = { jobId: string; status: string; attempt: number };
type ResultExport = { id: string; type: 'RESULT_EXPORT'; status: string; attempt: number; successCount: number;
  createdAt: string; finishedAt: string | null; expiresAt: string | null; failureReason: string | null; retryable: boolean };
type Detail = ResultExport & { resultFileId: string | null; fileName: string | null };
const path = '/api/v1/jobs/result-export';

const api = eltdApi.injectEndpoints({ endpoints: (builder) => ({
  createResultExport: builder.mutation<Receipt, { filter: ResultExportFilter; key: string }>({
    query: ({ filter, key }) => ({ url: path, method: 'POST', data: { filter }, headers: { 'Idempotency-Key': key } }),
    invalidatesTags: ['ResultExport'],
  }),
  resultExports: builder.query<Page<ResultExport>, { page: number }>({
    query: (params) => ({ url: path, params }),
    providesTags: ['ResultExport'],
  }),
  resultExport: builder.query<Detail, string>({
    query: (id) => ({ url: path + '/' + id }),
    providesTags: (_result, _error, id) => [{ type: 'ResultExport', id }],
  }),
  retryResultExport: builder.mutation<Receipt, { id: string; expectedAttempt: number }>({
    query: ({ id, expectedAttempt }) => ({ url: path + '/' + id + '/retry', method: 'POST', data: { expectedAttempt } }),
    invalidatesTags: ['ResultExport'],
  }),
}) });

export const { useCreateResultExportMutation, useResultExportsQuery, useResultExportQuery, useRetryResultExportMutation } = api;
