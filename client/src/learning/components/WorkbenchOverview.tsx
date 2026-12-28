// 展示待办汇总卡片，并把查询范围传给目标页面。
import { ArrowRightOutlined, AuditOutlined, ClockCircleOutlined, FileDoneOutlined, FolderOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Flex, Skeleton, Space, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useWorkbenchTodosQuery } from '../../api/workbench';
import { QueryError } from '../../components/QueryError';
import { timeLabel } from '../../utils/date-time';
import { PlanScopeFilters } from '../../training/plans/components/PlanScopeFilters';
import { workbenchPolling } from '../model/workbench-scope';
import type { WorkbenchFilters } from '../model/workbench-scope';

export function WorkbenchOverview({ filters, suffix, approve, review, manage, close }: {
  filters: WorkbenchFilters; suffix: string; approve: boolean; review: boolean; manage: boolean; close: boolean;
}) {
  const todos = useWorkbenchTodosQuery(filters, workbenchPolling);
  const cards = [
    { key: 'pendingApprovals', label: '待审批计划', href: '/admin/plans/approvals', visible: approve, icon: AuditOutlined },
    { key: 'pendingReviews', label: '待审核实践', href: '/admin/reviews', visible: review, icon: FileDoneOutlined },
    { key: 'expiredReviews', label: '审核已截止', href: '/workbench/expired-reviews', visible: review || manage, icon: ClockCircleOutlined },
    { key: 'pendingClosures', label: '待关闭计划', href: '/workbench/closures', visible: close, icon: FolderOutlined },
  ] as const;

  return <Space orientation="vertical" style={{ width: '100%' }}>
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
}
