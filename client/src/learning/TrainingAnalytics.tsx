// 展示培训统计、员工明细及结果导出入口。
import { Alert, Button, Card, Pagination, Select, Space, Statistic, Table, Tag, Typography } from 'antd';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../api';
import { useAnalyticsMembersQuery, useAnalyticsPlanOptionsQuery, useTrainingAnalyticsQuery } from '../api/analytics';
import type { AnalyticsMetric, DepartmentSummary } from '../api/analytics';
import { useCreateResultExportMutation } from '../api/result-exports';
import { QueryError } from '../components/QueryError';
import { timeLabel } from './learning-state';

const refreshOnOpen = { refetchOnMountOrArgChange: true } as const;
const refreshStatistics = { ...refreshOnOpen, pollingInterval: 15000 };
const metricLabels: Record<AnalyticsMetric, string> = {
  ALL: '全部成员', GRADUATED: '已结业', OVERDUE: '逾期合计', OVERDUE_REVIEW_OPEN: '逾期 · 审核窗口开放',
  OVERDUE_AWAITING_ARCHIVE: '逾期 · 待归档', NOT_GRADUATED: '已归档未结业',
};
const percent = (value: number | null) => value === null ? '暂无数据' : new Intl.NumberFormat('zh-CN', {
  style: 'percent', maximumFractionDigits: 2,
}).format(value);

export default function TrainingAnalytics() {
  const navigate = useNavigate();
  const permissions = useGetCurrentUserQuery().data?.permissionCodes ?? [];
  const canExport = permissions.includes('analytics:export');
  const canReadJobs = permissions.includes('job:read');
  const [createExport, exporting] = useCreateResultExportMutation();
  const exportRequest = useRef<{ filter: string; key: string }>(undefined);
  const [plan, setPlan] = useState<{ value: string; label: string }>();
  const [dept, setDept] = useState<Pick<DepartmentSummary, 'deptSnapshotId' | 'deptSnapshotName'>>();
  const [metric, setMetric] = useState<AnalyticsMetric>('ALL');
  const [page, setPage] = useState(1);
  const [planPage, setPlanPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const planOptions = useAnalyticsPlanOptionsQuery({ page: planPage, keyword: keyword || undefined }, refreshStatistics);
  const filters = { planId: plan?.value, deptId: dept?.deptSnapshotId };
  const summary = useTrainingAnalyticsQuery(filters, refreshStatistics);
  const members = useAnalyticsMembersQuery({ ...filters, metric, page }, refreshStatistics);
  const data = summary.error || summary.isFetching ? undefined : summary.currentData;
  const detail = members.error || members.isFetching ? undefined : members.currentData;
  const planChoices = planOptions.error || planOptions.isFetching ? undefined : planOptions.currentData;
  const selectedPlan = plan && { value: plan.value, label: planChoices?.items.find(({ id }) => id === plan.value)?.name ??
    (data?.overall.memberCount ? plan.label : '指定培训计划') };
  const resetPlanSearch = () => { setKeyword(''); setPlanPage(1); };

  const filterMembers = (next: AnalyticsMetric) => { setMetric(next); setPage(1); };
  const filterDepartment = (value?: DepartmentSummary, next: AnalyticsMetric = 'ALL') => { setDept(value); filterMembers(next); };
  const departmentCount = (row: DepartmentSummary, next: AnalyticsMetric, value: number) =>
    <Button type="link" onClick={() => filterDepartment(row, next)}>{value}</Button>;
  const exportResults = async () => {
    const filter = { ...filters, metric };
    const signature = JSON.stringify(filter);
    // 请求超时后按原筛选和幂等键核对，避免提交两份相同作业。
    if (exportRequest.current?.filter !== signature) exportRequest.current = { filter: signature, key: crypto.randomUUID() };
    const result = await createExport({ filter, key: exportRequest.current.key });
    if (result.data && canReadJobs) navigate('/admin/jobs/exports/' + result.data.jobId);
  };
  const cards = data ? [
    { label: '结业率', value: percent(data.overall.completionRate) },
    { label: '计划参与人次', value: data.overall.memberCount, metric: 'ALL' },
    { label: '已结业', value: data.overall.graduatedCount, metric: 'GRADUATED' },
    { label: '逾期合计', value: data.overall.overdueCount, metric: 'OVERDUE' },
    { label: '已归档未结业', value: data.overall.notGraduatedCount, metric: 'NOT_GRADUATED' },
  ] as const : [];

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <Select aria-label="统计计划" placeholder="全部计划" style={{ minWidth: 220 }} value={selectedPlan} labelInValue allowClear
        showSearch={{ filterOption: false, onSearch: (value) => { setKeyword(value.trim().slice(0, 120)); setPlanPage(1); } }}
        options={planChoices?.items.map(({ id, name }) => ({ value: id, label: name }))}
        loading={planOptions.isFetching} onChange={(value) => { setPlan(value); filterDepartment(); resetPlanSearch(); }}
        onOpenChange={(open) => { if (open) void planOptions.refetch(); else resetPlanSearch(); }}
        popupRender={(menu) => <>{menu}{(planChoices?.total ?? 0) > 20 &&
          <div onMouseDown={(event) => event.preventDefault()}><Pagination size="small" current={planPage} pageSize={20}
            total={planChoices?.total} showSizeChanger={false} onChange={setPlanPage} /></div>}</>} />
      {dept && <Tag>{dept.deptSnapshotName}</Tag>}
      {dept && <Button onClick={() => filterDepartment()}>清除部门筛选</Button>}
      <Button loading={summary.isFetching || members.isFetching || planOptions.isFetching} onClick={() => {
        void summary.refetch(); void members.refetch(); void planOptions.refetch();
      }}>刷新统计</Button>
      {canExport && <Button loading={exporting.isLoading} onClick={exportResults}>导出当前明细</Button>}
      {data && <Typography.Text type="secondary">汇总时间 {timeLabel(data.asOf)}</Typography.Text>}
    </Space>
    <QueryError error={planOptions.error ?? summary.error} />
    <QueryError error={exporting.error} />
    {exporting.data && !canReadJobs && <Alert type="success" showIcon title="导出已受理"
      description="当前账号缺少作业查询权限。如需查看进度或下载文件，请联系管理员补充授权。" />}
    <Space wrap>{cards.map((card) => <Card size="small" key={card.label}>
      <Statistic title={'metric' in card ? <Button type="link" onClick={() => filterMembers(card.metric)}>{card.label}</Button> : card.label}
        value={card.value} />
    </Card>)}</Space>
    <Typography.Title level={3}>部门汇总</Typography.Title>
    <Table rowKey="deptSnapshotId" dataSource={data?.rows} loading={summary.isFetching} columns={[
      { title: '冻结部门', render: (_, row) => <Button type="link" onClick={() => filterDepartment(row)}>{row.deptSnapshotName}</Button> },
      { title: '参与人次', render: (_, row) => departmentCount(row, 'ALL', row.memberCount) },
      { title: '已结业', render: (_, row) => departmentCount(row, 'GRADUATED', row.graduatedCount) },
      { title: '结业率', render: (_, row) => percent(row.completionRate) },
      { title: '逾期 · 审核窗口开放', render: (_, row) => departmentCount(row, 'OVERDUE_REVIEW_OPEN', row.overdueReviewOpenCount) },
      { title: '逾期 · 待归档', render: (_, row) => departmentCount(row, 'OVERDUE_AWAITING_ARCHIVE', row.overdueAwaitingArchiveCount) },
      { title: '已归档未结业', render: (_, row) => departmentCount(row, 'NOT_GRADUATED', row.notGraduatedCount) },
    ]} pagination={{ pageSize: 20, showSizeChanger: false }} />
    <Space wrap>
      <Typography.Title level={3} style={{ margin: 0 }}>成员明细</Typography.Title>
      <Select aria-label="明细指标" value={metric} onChange={filterMembers}
        options={(Object.entries(metricLabels) as [AnalyticsMetric, string][]).map(([value, label]) => ({ value, label }))} />
      {detail && <Typography.Text type="secondary">明细时间 {timeLabel(detail.asOf)}</Typography.Text>}
    </Space>
    <QueryError error={members.error} />
    <Table rowKey="id" dataSource={detail?.items} loading={members.isFetching} pagination={false} columns={[
      { title: '培训计划', dataIndex: 'planName' }, { title: '员工', dataIndex: 'employeeName' }, { title: '冻结部门', dataIndex: 'deptSnapshotName' },
      { title: '进度', render: (_, row) => row.totalCount === null ? '暂无数据' : `${row.completedCount} / ${row.totalCount}` },
      { title: '状态', render: (_, row) => row.memberState === 'IN_PROGRESS' ? '进行中' : row.memberState === 'NOT_RECORDED' ? '暂无结果' : metricLabels[row.memberState] },
      { title: '培训截止', render: (_, row) => timeLabel(row.dueAt) },
      { title: '审核截止', render: (_, row) => timeLabel(row.reviewUntil) },
    ]} />
    <Pagination current={page} total={detail?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    {detail && page > 1 && !detail.items.length && <Button onClick={() => setPage(1)}>返回第一页</Button>}
  </Space>;
}
