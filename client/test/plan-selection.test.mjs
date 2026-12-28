// 验证培训计划跨页选人、筛选全选和名单数量边界。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableStaffPage, changeSelectionPage, pageSelection, sameEmployeeFilter } from '../src/training/plans/model/plan-selection.ts';

test('人员减少或刷新旧链接时，页码收敛到最后一个有效页', () => {
  assert.equal(availableStaffPage(3, 20, 39), 2);
  assert.equal(availableStaffPage(8, 20, 0), 1);
  assert.equal(availableStaffPage(2, 20, 40), 2);
  assert.equal(availableStaffPage(1, 20, 50), 1);
});

test('显式跨页勾选只替换当前页，回到前一页仍可修改', () => {
  const first = changeSelectionPage(null, {}, ['a', 'b'], ['a', 'b']).selection;
  const second = changeSelectionPage(first, {}, ['c', 'd'], ['d']).selection;
  assert.deepEqual(second, { mode: 'EXPLICIT', ids: ['a', 'b', 'd'] });
  assert.deepEqual(pageSelection(second, {}, ['c', 'd']), ['d']);
  assert.deepEqual(changeSelectionPage(second, {}, ['a', 'b'], ['b']).selection,
    { mode: 'EXPLICIT', ids: ['d', 'b'] });
});

test('筛选全选跨页保留排除项，重新勾选可以恢复当前页成员', () => {
  const filter = { deptId: 'support', keyword: '测试' };
  const base = { mode: 'ALL_MATCHING', filter, excludedIds: [] };
  const first = changeSelectionPage(base, filter, ['a', 'b'], ['a']).selection;
  const second = changeSelectionPage(first, filter, ['c', 'd'], ['d']).selection;
  assert.deepEqual(second.excludedIds, ['b', 'c']);
  assert.deepEqual(pageSelection(second, filter, ['a', 'b']), ['a']);
  assert.deepEqual(changeSelectionPage(second, filter, ['a', 'b'], ['a', 'b']).selection.excludedIds, ['c']);
});

test('切换筛选保留原全选契约，选人只接受当前页面的 ID', () => {
  const saved = { mode: 'ALL_MATCHING', filter: { deptId: 'support' }, excludedIds: ['a'] };
  assert.equal(sameEmployeeFilter(saved.filter, { deptId: 'support', keyword: '', status: 'ACTIVE' }), true);
  assert.deepEqual(pageSelection(saved, { deptId: 'engineering' }, ['a', 'b']), []);
  assert.equal(changeSelectionPage(saved, { deptId: 'engineering' }, ['a', 'b'], ['b']).selection, saved);
  assert.deepEqual(changeSelectionPage(null, {}, ['c'], ['c', 'old-response']).selection.ids, ['c']);
});

test('显式名单与排除名单最多各 1000 个员工', () => {
  const ids = Array.from({ length: 1000 }, (_, index) => 'old-' + index);
  for (const selection of [{ mode: 'EXPLICIT', ids }, { mode: 'ALL_MATCHING', filter: {}, excludedIds: ids }]) {
    const checked = selection.mode === 'EXPLICIT' ? ['new'] : [];
    const result = changeSelectionPage(selection, {}, ['new'], checked);
    assert.equal(result.limit, true);
    assert.equal(result.selection, selection);
  }
});
