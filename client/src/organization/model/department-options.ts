// 将部门树展开为带路径及停用标志的选择项。
import type { DepartmentNode } from '../../api/organization';

export function departmentOptions(nodes: DepartmentNode[], path = ''): { value: string; label: string; disabled: boolean }[] {
  return nodes.flatMap((node) => {
    const label = path ? path + ' / ' + node.name : node.name;
    return [
      { value: node.id, label, disabled: node.status === 'INACTIVE' },
      ...departmentOptions(node.children, label),
    ];
  });
}
