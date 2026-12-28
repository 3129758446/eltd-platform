// 维护通用启停状态文案、筛选选项与停用确认规则。
export type ActiveStatus = 'ACTIVE' | 'INACTIVE';

export const statusOptions: { value: ActiveStatus; label: string }[] = [
  { value: 'ACTIVE', label: '在用' },
  { value: 'INACTIVE', label: '停用' },
];

export function statusLabel(status: ActiveStatus) {
  return status === 'ACTIVE' ? '在用' : '停用';
}

export function confirmDeactivation(previous: ActiveStatus | undefined, next: ActiveStatus | undefined, label: string, description: string) {
  return previous === 'ACTIVE' && next === 'INACTIVE'
    ? { title: `停用${label}？`, description, okText: '确认停用' }
    : undefined;
}
