import type { DepartmentNode, Status } from '../api/organization';

export const statusOptions = [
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

export function departmentOptions(nodes: DepartmentNode[], path = ''): { value: string; label: string; disabled: boolean }[] {
  return nodes.flatMap((node) => {
    const label = path ? path + ' / ' + node.name : node.name;
    return [
      { value: node.id, label, disabled: node.status === 'INACTIVE' },
      ...departmentOptions(node.children, label),
    ];
  });
}
