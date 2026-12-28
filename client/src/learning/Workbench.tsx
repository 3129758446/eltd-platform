// 展示当前用户的培训待办总览、待关闭计划和过期审核明细。
import { BackButton } from '../app/BackButton';
import { ArrowRightOutlined, AuditOutlined, ClockCircleOutlined, FileDoneOutlined, FolderOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Flex, Pagination, Skeleton, Space, Table, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../api';
import { useWorkbenchClosuresQuery, useWorkbenchExpiredReviewsQuery, useWorkbenchTodosQuery } from '../api/workbench';
import { QueryError } from '../components/QueryError';
import { PlanScopeFilters } from '../training/plans/components/PlanScopeFilters';
import { timeLabel } from './learning-state';

const polling = { pollingInterval: 15_000, refetchOnMountOrArgChange: true };

export default function Workbench() {
  const { section } = useParams();
  const [params] = useSearchParams();
  return <WorkbenchView key={section + ':' + params.toString()} section={section} params={params} />;
}

function WorkbenchView({ section, params }: { section?: string; params: URLSearchParams }) {
  const [page, setPage] = useState(1);
  const permissions = useGetCurrentUserQuery().data?.permissionCodes ?? [];
  const approve = permissions.includes('training:plan:approve');
  const review = permissions.includes('practice:review');
  const manage = permissions.includes('training:plan:create');
  const close = manage && permissions.includes('training:plan:close');
  const filters = { planId: params.get('planId') || undefined, deptId: params.get('deptId') || undefined };
  const suffix = params.size ? '?' + params.toString() : '';
  const showExpired = section === 'expired-reviews' && (review || manage);
  const showClosures = section === 'closures' && close;
  const todos = useWorkbenchTodosQuery(filters, { ...polling, skip: section !== undefined });
  const expired = useWorkbenchExpiredReviewsQuery({ page, ...filters }, { ...polling, skip: !showExpired });
  const closures = useWorkbenchClosuresQuery({ page, ...filters }, { ...polling, skip: !showClosures });
  const cards = [
    { key: 'pendingApprovals', label: '待审批计划', href: '/admin/plans/approvals', visible: approve, icon: AuditOutlined },
    { key: 'pendingReviews', label: '待审核实践', href: '/admin/reviews', visible: review, icon: FileDoneOutlined },
    { key: 'expiredReviews', label: '审核已截止', href: '/workbench/expired-reviews', visible: review || manage, icon: ClockCircleOutlined },
    { key: 'pendingClosures', label: '待关闭计划', href: '/workbench/closures', visible: close, icon: FolderOutlined },
  ] as const;

  if (!section) return <Space orientation="vertical" style={{ width: '100%' }}>
    <div className="eltd-workbench-toolbar">
      <Flex align="center" justify="space-between" wrap="wrap" gap="small">
        <Space wrap>
          <PlanScopeFilters />
          {!todos.error && todos.currentData && <Typography.Text type="secondary">统计时间 {timeLabel(todos.currentData.asOf)}</Typography.Text>}
        </Space>
        <Button icon={<ReloadOutlined aria-hidden="true" />} onClick={todos.refetch} loading={todos.isFetching}>刷新待办</Button>
      </Flex>
    </div>
    <QueryError error={todos.error} />
    {todos.isFetching && !todos.currentData && <Skeleton active paragraph={{ rows: 2 }} />}
    {!todos.error && todos.currentData && <section className="eltd-workbench-metrics" aria-label="待办分类">
      {cards.filter(({ visible }) => visible).map(({ key, label, href, icon: Icon }) =>
        <Link key={key} className="eltd-metric" to={href + suffix}>
          <span className="eltd-metric-icon"><Icon aria-hidden="true" /></span><ArrowRightOutlined aria-hidden="true" />
          <span>{label}</span><strong>{todos.currentData![key]}</strong>
        </Link>)}
    </section>}
  </Space>;

  const query = showClosures ? closures : expired;
  if (!showClosures && !showExpired) return <BackButton to={'/workbench' + suffix} label="返回待办工作台" />;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space>
      <BackButton to={'/workbench' + suffix} label="返回待办工作台" />
      <Button onClick={query.refetch} loading={query.isFetching}>刷新列表</Button>
      {!query.error && query.currentData && <Typography.Text type="secondary">统计时间 {timeLabel(query.currentData.asOf)}</Typography.Text>}
    </Space>
    <Typography.Title level={3}>{showClosures ? '待关闭计划' : '审核已截止，待归档'}</Typography.Title>
    <PlanScopeFilters />
    <QueryError error={query.error} />
    {showClosures ? <Table rowKey="id" dataSource={closures.error ? [] : closures.currentData?.items} pagination={false} loading={closures.isFetching}
      columns={[{ title: '培训计划', render: (_, row) => <Link to={'/admin/plans/' + row.id}>{row.name}</Link> },
        { title: '审核截止', render: (_, row) => timeLabel(row.reviewUntil) }]} /> :
      <Table rowKey="id" dataSource={expired.error ? [] : expired.currentData?.items} pagination={false} loading={expired.isFetching}
        columns={[{ title: '培训计划', render: (_, row) => row.canReadPlan ? <Link to={'/admin/plans/' + row.planId}>{row.planName}</Link> : row.planName },
          { title: '员工', dataIndex: 'employeeName' },
          { title: '实践任务', render: (_, row) => row.canReadSubmission ? <Link to={'/admin/reviews/' + row.id}>{row.taskTitle}</Link> : row.taskTitle },
          { title: '提交时间', render: (_, row) => timeLabel(row.submittedAt) },
          { title: '审核截止', render: (_, row) => timeLabel(row.reviewUntil) }]} />}
    <Pagination current={page} total={query.error ? 0 : query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    {page > 1 && query.currentData && !query.currentData.items.length && !query.isFetching &&
      <Button onClick={() => setPage(1)}>返回第一页</Button>}
  </Space>;
}
