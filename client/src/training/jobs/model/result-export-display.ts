// 定义培训结果导出的状态、失败原因和查询频率。
import { timeLabel } from '../../../utils/date-time';

export const resultExportsPath = '/admin/jobs/exports';
export const resultExportStates: Record<string, string> = { QUEUED: '待执行', RETRY_PENDING: '待重试', RUNNING: '生成中', SUCCEEDED: '已完成', FAILED: '导出失败' };
export const resultExportFailureReasons: Record<string, string> = { EXPORT_PERMISSION_CHANGED: '导出范围的权限已变化，请调整筛选后重新发起',
  EXPORT_LIMIT_EXCEEDED: '最多导出 50,000 条记录，请缩小筛选范围', DISPATCH_EXHAUSTED: '队列派发失败，可重试',
  PROCESSING_FAILED: '文件生成中断，可重试' };
export const resultExportDate = (value: string | null) => value ? timeLabel(value) : '—';
export const resultExportPolling = { pollingInterval: 4000, refetchOnMountOrArgChange: true };
