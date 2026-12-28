// 为培训统计定义指标名称、比例格式和读取周期。
import type { AnalyticsMetric } from '../../api/analytics';

const refreshOnOpen = { refetchOnMountOrArgChange: true } as const;

export const refreshStatistics = { ...refreshOnOpen, pollingInterval: 15000 };

export const metricLabels: Record<AnalyticsMetric, string> = {
  ALL: '全部成员', GRADUATED: '已结业', OVERDUE: '逾期合计', OVERDUE_REVIEW_OPEN: '逾期 · 审核窗口开放',
  OVERDUE_AWAITING_ARCHIVE: '逾期 · 待归档', NOT_GRADUATED: '已归档未结业',
};

export const percent = (value: number | null) => value === null ? '暂无数据' : new Intl.NumberFormat('zh-CN', {
  style: 'percent', maximumFractionDigits: 2,
}).format(value);
