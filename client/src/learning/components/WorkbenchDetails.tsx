// 分页展示未关闭计划或到期审核，并按资源权限生成详情链接。
import { Button, Pagination, Space, Table, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useWorkbenchClosuresQuery, useWorkbenchExpiredReviewsQuery } from '../../api/workbench';
import { BackButton } from '../../app/BackButton';
import { QueryError } from '../../components/QueryError';
import { timeLabel } from '../../utils/date-time';
import { PlanScopeFilters } from '../../training/plans/components/PlanScopeFilters';
import { workbenchPolling } from '../model/workbench-scope';
import type { WorkbenchFilters } from '../model/workbench-scope';

export function WorkbenchDetails({ filters, suffix, showClosures }: {
  filters: WorkbenchFilters; suffix: string; showClosures: boolean;
}) {
  const [page, setPage] = useState(1);
  const expired = useWorkbenchExpiredReviewsQuery({ page, ...filters }, { ...workbenchPolling, skip: showClosures });
  const closures = useWorkbenchClosuresQuery({ page, ...filters }, { ...workbenchPolling, skip: !showClosures });
  const query = showClosures ? closures : expired;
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
