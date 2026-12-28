// 为计划下发作业定义状态选项、轮询和下发人数显示。
import type { PublishJob } from '../../../api/plans';
import { jobStatuses } from './publish-job-labels';

export const publishJobsPath = '/admin/jobs';
export const statusOptions = Object.entries(jobStatuses).map(([value, label]) => ({ value, label }));
export const itemOptions = [{ value: 'SUCCEEDED', label: '成功' }, { value: 'FAILED', label: '失败' }] as const;
export const activeStatuses = ['QUEUED', 'RETRY_PENDING', 'RUNNING'];
export const publishProgress = ({ successCount, expectedCount }: PublishJob) => `${successCount} / ${expectedCount ?? '—'} 人`;
export const publishJobPolling = { refetchOnMountOrArgChange: true, pollingInterval: 5000 };
