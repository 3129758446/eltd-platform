// 在计划表单中处理员工筛选、跨页选择和筛选全选。
import { Alert, Button, Input, Pagination, Popconfirm, Select, Space, Table, TreeSelect, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLazyPlanEmployeeOptionsQuery, usePlanEmployeeFiltersQuery } from '../../../api/plans';
import type { EmployeeSelectionFilter, PlanSelection } from '../../../api/plans';
import { QueryError } from '../../../components/QueryError';
import { availableStaffPage, changeSelectionPage, pageSelection, sameEmployeeFilter } from '../model/plan-selection';

const pageSize = 20;
const paramsKeys = { page: 'staffPage', dept: 'staffDept', pos: 'staffPosition', keyword: 'staffKeyword' };

function readStaffPage(value: string | null) {
  if (value && /^\d+$/.test(value)) return Math.min(4294967295, Math.max(1, Number(value)));
  return 1;
}

export function PlanEmployeePicker({ planId, revision, value = null, onChange, disabled = false }: {
  planId?: string; revision?: number; value?: PlanSelection | null; onChange?: (value: PlanSelection | null) => void; disabled?: boolean;
}) {
  const initial = value?.mode === 'ALL_MATCHING' ? value.filter : {};
  const [params, setParams] = useSearchParams();
  const pageParam = params.get(paramsKeys.page);
  const page = readStaffPage(pageParam);
  const deptId = pageParam === null ? initial.deptId : params.get(paramsKeys.dept) ?? undefined;
  const positionId = pageParam === null ? initial.positionId : params.get(paramsKeys.pos) ?? undefined;
  const appliedKeyword = (pageParam === null ? initial.keyword : params.get(paramsKeys.keyword))?.trim().slice(0, 100) || undefined;
  const filter = useMemo<EmployeeSelectionFilter>(() => ({ deptId, positionId, keyword: appliedKeyword }), [deptId, positionId, appliedKeyword]);
  const [typedValue, setTypedValue] = useState<{ from?: string; text: string }>();
  const [overLimit, setOverLimit] = useState(false);
  const typed = typedValue && typedValue.from === appliedKeyword ? typedValue.text : appliedKeyword ?? '';
  const keyword = typed.trim();
  const waiting = keyword !== (appliedKeyword ?? '');
  const metadata = usePlanEmployeeFiltersQuery();
  const [loadStaff, staff] = useLazyPlanEmployeeOptionsQuery();
  const request = useRef<ReturnType<typeof loadStaff>>(undefined);
  const writeFilter = useCallback((next: EmployeeSelectionFilter, nextPage: number) => {
    setParams((old) => {
      const result = new URLSearchParams(old);
      result.set(paramsKeys.page, String(nextPage));
      for (const [key, value] of [[paramsKeys.dept, next.deptId], [paramsKeys.pos, next.positionId], [paramsKeys.keyword, next.keyword]] as const) {
        if (value) result.set(key, value);
        else result.delete(key);
      }
      return result;
    }, { replace: true });
  }, [setParams]);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => writeFilter({ ...filter, keyword: keyword || undefined }, 1), 300);
    return () => window.clearTimeout(timer);
  }, [filter, keyword, waiting, writeFilter]);
  useEffect(() => {
    // 仅在参数真正变化时取消旧请求，避免 StrictMode 的同参数重挂载取消共享查询。
    const prior = request.current;
    if (prior && (prior.arg.planId !== planId || prior.arg.page !== page || prior.arg.revision !== revision || !sameEmployeeFilter(prior.arg, filter))) prior.abort();
    request.current = loadStaff({ ...filter, planId, revision, page, pageSize });
  }, [filter, loadStaff, page, planId, revision]);

  const args = staff.originalArgs;
  const current = args && args.planId === planId && args.page === page &&
    args.revision === revision && sameEmployeeFilter(args, filter);
  const staffError = current ? staff.error : undefined;
  const rows = waiting || !current || staffError ? [] : staff.currentData?.items ?? [];
  const total = waiting || !current || staffError ? 0 : staff.currentData?.total ?? 0;
  const validPage = current && !waiting && !staff.isFetching && !staffError && staff.currentData
    ? availableStaffPage(page, pageSize, total) : page;
  useEffect(() => {
    // 仅用当前参数的新响应修正 URL，防止加载中的空表或旧总数把页码重置。
    if (!disabled && validPage !== page) writeFilter(filter, validPage);
  }, [disabled, filter, page, validPage, writeFilter]);
  const visibleIds = rows.map(({ id }) => id);
  const otherFilter = value?.mode === 'ALL_MATCHING' && !sameEmployeeFilter(value.filter, filter);
  const departments = metadata.error ? [] : metadata.currentData?.departments ?? [];
  const departmentById = new Map(departments.map((department) => [department.id, department.name]));
  const loading = waiting || !current || staff.isFetching || validPage !== page;
  const canSelect = !disabled && !loading && !staffError;
  const canSelectAll = canSelect && total > 0 && (value?.mode !== 'ALL_MATCHING' || otherFilter || value.excludedIds.length > 0);
  const chooseFiltered = () => {
    if (!canSelectAll) return;
    setOverLimit(false);
    onChange?.({ mode: 'ALL_MATCHING', filter: { ...filter, status: 'ACTIVE' }, excludedIds: [] });
  };

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <TreeSelect aria-label="部门筛选（含下级）" placeholder="全部部门" allowClear treeDataSimpleMode
        popupMatchSelectWidth={false} classNames={{ popup: { root: 'eltd-picker-popup' } }} style={{ minWidth: 160 }}
        disabled={disabled || Boolean(metadata.error)} value={filter.deptId}
        treeData={departments.map(({ id, name, parentId }) => ({
          id, pId: parentId && departmentById.has(parentId) ? parentId : null, value: id, title: name,
        }))}
        onChange={(deptId) => writeFilter({ ...filter, deptId }, 1)} />
      <Select aria-label="岗位筛选" placeholder="全部岗位" allowClear popupMatchSelectWidth={false}
        classNames={{ popup: { root: 'eltd-picker-popup' } }} style={{ minWidth: 140 }} disabled={disabled || Boolean(metadata.error)}
        value={filter.positionId} options={metadata.error ? [] : metadata.currentData?.positions.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={(positionId) => writeFilter({ ...filter, positionId }, 1)} />
      <Input aria-label="员工姓名或工号" placeholder="按姓名或工号搜索" allowClear maxLength={100} value={typed}
        disabled={disabled} onChange={(event) => setTypedValue({ from: appliedKeyword, text: event.target.value })}
        onPressEnter={(event) => {
          event.preventDefault();
          if (waiting) writeFilter({ ...filter, keyword: keyword || undefined }, 1);
        }} />
    </Space>
    <QueryError error={staffError ?? metadata.error} />
    {staffError && <Button disabled={disabled || waiting} onClick={() => {
      request.current = loadStaff({ ...filter, planId, revision, page, pageSize });
    }}>重试员工查询</Button>}
    <Space wrap>
      <Typography.Text>{value?.mode === 'ALL_MATCHING' ? `按已选筛选全选，已排除 ${value.excludedIds.length} 人` :
        `显式选择 ${value?.ids.length ?? 0} 人`}</Typography.Text>
      {value ? <Popconfirm title="用当前筛选全选替换已选名单？" onConfirm={chooseFiltered}>
        <Button disabled={!canSelectAll}>全选当前筛选</Button>
      </Popconfirm> : <Button disabled={!canSelectAll} onClick={chooseFiltered}>全选当前筛选</Button>}
      <Button disabled={disabled || !value} onClick={() => { setOverLimit(false); onChange?.(null); }}>清空选择</Button>
    </Space>
    {otherFilter && <Alert type="info" title="已保留原筛选的全选范围。应用当前筛选后可在此列表调整排除人员。" />}
    {overLimit && <Alert type="warning" title="显式选择与排除名单各最多 1000 人，请调整筛选范围。" />}
    {total > 1000 && <Typography.Text type="secondary">当前筛选匹配超过 1000 人。培训名单最多 1000 人，以服务端预览为准。</Typography.Text>}
    <Table rowKey="id" pagination={false} dataSource={rows} loading={loading}
      rowSelection={{
        selectedRowKeys: pageSelection(value, filter, visibleIds),
        getCheckboxProps: () => ({ disabled: !canSelect || otherFilter }),
        onChange: (keys) => {
          if (!canSelect || otherFilter) return;
          const next = changeSelectionPage(value, filter, visibleIds, keys.map(String));
          setOverLimit(next.limit);
          if (!next.limit) onChange?.(next.selection);
        },
      }} columns={[
        { title: '姓名', dataIndex: 'displayName' },
        { title: '工号', dataIndex: 'employeeNo' },
        { title: '部门', render: (_, row) => departmentById.get(row.deptId) ?? row.deptId },
      ]} />
    <Pagination current={page} pageSize={pageSize} total={total} showSizeChanger={false}
      disabled={disabled || waiting} onChange={(nextPage) => writeFilter(filter, nextPage)} />
  </Space>;
}
