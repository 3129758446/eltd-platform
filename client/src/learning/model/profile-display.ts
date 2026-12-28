// 定义档案查询时机和缺失时间的展示文案。
import { timeLabel } from '../../utils/date-time';

export const refreshOnOpen = { refetchOnMountOrArgChange: true } as const;

export const dateLabel = (date: string | null) => date ? timeLabel(date) : '—';
