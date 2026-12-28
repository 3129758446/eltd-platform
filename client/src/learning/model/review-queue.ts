// 定义导师审核路径与列表分组。
import type { ReviewGroup } from '../../api/learning';

export const root = '/admin/reviews';

export const labels: Record<ReviewGroup, string> = { PENDING: '待审核', EXPIRED: '已截止', APPROVED: '已通过', RETURNED: '已退回', HISTORY: '全部记录' };

export const groups = Object.entries(labels).map(([value, label]) => ({ value: value as ReviewGroup, label }));
