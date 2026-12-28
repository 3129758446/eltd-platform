// 处理培训名单当前页勾选、跨页保留与排除项限制。
import type { EmployeeSelectionFilter, PlanSelection } from '../../../api/plans';

export function sameEmployeeFilter(left: EmployeeSelectionFilter, right: EmployeeSelectionFilter) {
  return left.deptId === right.deptId && left.positionId === right.positionId && (left.keyword ?? '') === (right.keyword ?? '');
}

export function availableStaffPage(page: number, pageSize: number, total: number) {
  return Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
}

export function pageSelection(selection: PlanSelection | null, filter: EmployeeSelectionFilter, visibleIds: string[]) {
  if (!selection) return [];
  if (selection.mode === 'ALL_MATCHING') {
    if (!sameEmployeeFilter(selection.filter, filter)) return [];
    const excluded = new Set(selection.excludedIds);
    return visibleIds.filter((id) => !excluded.has(id));
  }
  const selected = new Set(selection.ids);
  return visibleIds.filter((id) => selected.has(id));
}

// 勾选变化仅作用于当前可见页。筛选全选时保存排除项，显式选择时保留其他页的成员。
export function changeSelectionPage(selection: PlanSelection | null, filter: EmployeeSelectionFilter, visibleIds: string[], checked: string[]) {
  const page = new Set(visibleIds);
  const selected = new Set(checked.filter((id) => page.has(id)));
  if (selection?.mode === 'ALL_MATCHING') {
    if (!sameEmployeeFilter(selection.filter, filter)) return { selection, limit: false };
    // 只修改当前页的排除项，未加载页面和原筛选条件保留。
    const excludedIds = [...selection.excludedIds.filter((id) => !page.has(id)), ...visibleIds.filter((id) => !selected.has(id))];
    if (excludedIds.length > 1000) return { selection, limit: true };
    return { selection: { ...selection, excludedIds }, limit: false };
  }
  const ids = [...(selection?.ids.filter((id) => !page.has(id)) ?? []), ...selected];
  if (ids.length > 1000) return { selection, limit: true };
  return { selection: ids.length ? { mode: 'EXPLICIT' as const, ids } : null, limit: false };
}
