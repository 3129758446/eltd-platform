// 统一计划详情与发布作业页面的状态和失败原因文案。
export const jobStatuses: Record<string, string> = {
  QUEUED: '等待下发', RETRY_PENDING: '等待重试', RUNNING: '正在生成学习任务', SUCCEEDED: '下发完成', FAILED: '下发失败',
};
export const failureLabels: Record<string, string> = {
  PUBLISH_DEADLINE_EXCEEDED: '培训已到截止时间', OPERATOR_TERMINATED: '运维已终止下发',
  PROCESSING_FAILED: '生成学习任务时发生错误', INTEGRITY_MISMATCH: '学习任务完整性检查失败',
  TRANSIENT_DEPENDENCY_FAILURE: '依赖服务暂时不可用', DISPATCH_EXHAUSTED: '队列派发失败',
  INVALID_INPUT: '冻结数据无效', RESOURCE_UNAVAILABLE: '培训资源不可用',
};
