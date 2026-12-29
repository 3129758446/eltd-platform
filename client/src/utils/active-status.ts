// 维护通用启停状态文案、筛选选项与停用确认规则。
import type { Status } from '@/api/types';

export const statusOptions: { value: Status; label: string }[] = [
  { value: 'ACTIVE', label: '在用' },
  { value: 'INACTIVE', label: '停用' },
];

export function statusLabel(status: Status) {
  return status === 'ACTIVE' ? '在用' : '停用';
}

export function confirmDeactivation(previous: Status | undefined, next: Status | undefined, label: string, description: string) {
  return previous === 'ACTIVE' && next === 'INACTIVE'
    ? { title: `停用${label}？`, description, okText: '确认停用' }
    : undefined;
}
