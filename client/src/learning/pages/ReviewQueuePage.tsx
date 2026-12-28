// 查询当前导师的待审实践与历史记录，并同步 URL 筛选。
import { Button, Pagination, Select, Space, Table } from 'antd';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useReviewPlanOptionsQuery, useReviewQueueQuery } from '../../api/learning';
import { QueryError } from '../../components/QueryError';
import { PlanScopeFilters } from '../../training/plans/components/PlanScopeFilters';
import { usePlanListLocation } from '../../training/plans/model/plan-list-location';
import { timeLabel } from '../../utils/date-time';
import { useBoundary } from '../model/learning-state';
import { root, labels, groups } from '../model/review-queue';

export default function ReviewQueue() {
  const { params, page, setPage, setFilter } = usePlanListLocation();
  const group = groups.find(({ value }) => value === params.get('group'))?.value ?? 'PENDING';
  const planId = params.get('planId') || undefined;
  const [plan, setPlan] = useState<{ value: string; label: ReactNode }>();
  const [optionPage, setOptionPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const plans = useReviewPlanOptionsQuery({ page: optionPage, pageSize: 20, keyword: keyword || undefined },
    { refetchOnMountOrArgChange: true, pollingInterval: 15_000 });
  const options = plans.error ? [] : plans.currentData?.items.map(({ id, name }) => ({ value: id, label: name })) ?? [];
  const optionTotal = plans.error ? 0 : plans.data?.total ?? 0;
  const searchPlans = (value: string) => {
    setKeyword(value.trim().slice(0, 120));
    setOptionPage(1);
  };
  const query = useReviewQueueQuery({ page, group, planId, deptId: params.get('deptId') || undefined },
    { refetchOnMountOrArgChange: true, pollingInterval: 15_000 });
  const rows = query.error ? [] : query.currentData?.items ?? [];
  const boundary = rows.filter((row) => row.nextBoundaryAt).sort((a, b) => a.nextBoundaryAt!.localeCompare(b.nextBoundaryAt!))[0];
  useBoundary(boundary, query.refetch);
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <Select aria-label="审核状态" value={group} options={groups} onChange={(value) => setFilter('group', value)} />
      <Select aria-label="培训计划筛选" placeholder="全部培训计划" style={{ minWidth: 220 }} allowClear labelInValue
        value={planId ? { value: planId, label: plan?.value === planId ? plan.label : options.find(({ value }) => value === planId)?.label ?? '指定培训计划' } : undefined}
        options={options} loading={plans.isFetching}
        showSearch={{ filterOption: false, onSearch: searchPlans }}
        onOpenChange={(open) => { if (!open) searchPlans(''); }}
        onChange={(value) => {
          setPlan(value);
          setFilter('planId', value?.value);
          searchPlans('');
        }}
        popupRender={(menu) => <>{menu}{optionTotal > 20 && <div onMouseDown={(event) => event.preventDefault()}>
          <Pagination size="small" current={optionPage} pageSize={20} total={optionTotal} showSizeChanger={false} onChange={setOptionPage} />
        </div>}</>} />
    </Space>
    <PlanScopeFilters planName={options.find(({ value }) => value === planId)?.label} />
    <QueryError error={plans.error} />
    <QueryError error={query.error} />
    <Table rowKey="submissionId" loading={query.isFetching} dataSource={rows} pagination={false}
      columns={[
        { title: '实践任务', render: (_, item) => <Link to={{ pathname: root + '/' + item.submissionId, search: params.toString() }}>{item.taskTitle}</Link> },
        { title: '员工', dataIndex: 'employeeName' },
        { title: '提交时间', render: (_, item) => timeLabel(item.submittedAt) },
        { title: '状态', render: (_, item) => labels[item.group] },
      ]} />
    <Pagination current={page} total={query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    {page > 1 && !query.error && query.currentData && !query.isFetching && !rows.length &&
      <Button onClick={() => setPage(1)}>返回第一页</Button>}
  </Space>;
}
