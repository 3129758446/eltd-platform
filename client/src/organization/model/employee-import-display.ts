// 定义员工导入路径、查询轮询和作业提示。
export const importJobsPath = '/admin/jobs/imports';
export const importJobPolling = { refetchOnMountOrArgChange: true, pollingInterval: 4000 };
export const importJobStates: Record<string, string> = { QUEUED: '待执行', RETRY_PENDING: '待重试', RUNNING: '导入中', SUCCEEDED: '已完成',
  PARTIAL_SUCCESS: '部分成功', FAILED: '导入失败' };
export const importFailureReasons: Record<string, string> = { IMPORT_ROWS_INVALID: '所有行校验失败，请下载明细后修正',
  IMPORT_PERMISSION_CHANGED: '员工管理权限已经变化', IMPORT_INPUT_UNAVAILABLE: '源文件不可用，请重新上传',
  PROCESSING_FAILED: '导入处理异常，可重试的作业将从已完成行继续', DISPATCH_EXHAUSTED: '队列派发失败' };
