// 展示员工本人的培训计划和待办学习任务。
import { Button, Card, Pagination, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLearnerPlansQuery } from '../../api/learning';
import type { LearnerPlan } from '../../api/learning';
import { QueryError } from '../../components/QueryError';
import { ProgressValue } from '../components/LearningProgress';
import { timeLabel } from '../../utils/date-time';
import { statusLabel, useBoundary } from '../model/learning-state';

export default function MyPlans() {
  const [page, setPage] = useState(1);
  const result = useLearnerPlansQuery({ page }, { refetchOnMountOrArgChange: true });
  const data = result.error ? undefined : result.currentData;
  useBoundary(data, result.refetch);
  const nextTask = data?.nextTask;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <QueryError error={result.error} />
    {data && <Card title="下一学习任务" extra={nextTask?.dueSoon && <Tag color="warning">24 小时内截止</Tag>}>
      {nextTask ? <Space orientation="vertical">
        <Link to={'/learning/tasks/' + nextTask.id}>{nextTask.title}</Link>
        <Typography.Text type="secondary">{nextTask.planName} · {nextTask.type === 'READ' ? '阅读' : '实践'} · 截止 {timeLabel(nextTask.dueAt)}</Typography.Text>
      </Space> : <Typography.Text type="secondary">当前暂无可操作任务</Typography.Text>}
    </Card>}
    <Typography.Title level={3}>我的培训</Typography.Title>
    <Button onClick={() => { void result.refetch(); }} loading={result.isFetching}>刷新计划</Button>
    <Table<LearnerPlan> rowKey="id" dataSource={result.error ? [] : result.currentData?.items} loading={result.isFetching} pagination={false}
      columns={[
        { title: '计划', render: (_, plan) => <Link to={'/learning/plans/' + plan.id}>{plan.name}</Link> },
        { title: '状态', render: (_, plan) => <Tag>{statusLabel[plan.outcome ?? plan.status]}</Tag> },
        { title: '培训截止', render: (_, plan) => timeLabel(plan.dueAt) },
        { title: '进度', render: (_, plan) => <ProgressValue {...plan} /> },
      ]} />
    <Pagination current={page} total={result.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}
