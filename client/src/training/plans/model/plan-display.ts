// 维护培训计划路径、模式、状态与操作文案。
import type { PlanMode } from '../../../api/plans';

export const root = '/admin/plans';

export const modes: { value: PlanMode; label: string }[] = [
  { value: 'PHASED', label: '阶段培养' }, { value: 'QUICK', label: '快速培训' },
];

export const statuses: Record<string, string> = { DRAFT: '草稿', PENDING: '待审批', APPROVED: '已批准',
  PUBLISHING: '下发中', ACTIVE: '已激活', PUBLISH_FAILED: '下发失败', CLOSED: '已关闭', CANCELLED: '已取消' };

export const actions = { SUBMIT: '提交审批', APPROVE: '通过', REJECT: '驳回', WITHDRAW: '撤回' };
