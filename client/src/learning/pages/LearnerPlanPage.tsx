// 展示本人的计划详情、进度与学习任务。
import { Card, Descriptions, List, Space, Spin, Tag, Typography } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { useLearnerPlanQuery } from '../../api/learning';
import { BackButton } from '../../app/BackButton';
import { QueryError } from '../../components/QueryError';
import { ProgressValue } from '../components/LearningProgress';
import { timeLabel } from '../../utils/date-time';
import { statusLabel, useBoundary } from '../model/learning-state';

export default function PlanDetails() {
  const { id = '' } = useParams();
  const result = useLearnerPlanQuery(id, { refetchOnMountOrArgChange: true });
  const plan = result.error ? undefined : result.currentData;
  useBoundary(plan, result.refetch);
  const back = <BackButton to="/learning" label="返回我的培训" />;
  if (!plan || result.isFetching) return <Space orientation="vertical" align="start">
    {back}
    {result.error ? <QueryError error={result.error} /> : <Spin />}
  </Space>;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {back}
    <Typography.Title level={3}>{plan.name}</Typography.Title>
    <Descriptions items={[
      { key: 'start', label: '开放时间', children: timeLabel(plan.startAt) },
      { key: 'due', label: '培训截止', children: timeLabel(plan.dueAt) },
      { key: 'review', label: '审核截止', children: timeLabel(plan.reviewUntil) },
      { key: 'state', label: '状态', children: statusLabel[plan.outcome ?? plan.status] },
    ]} />
    <ProgressValue {...plan} />
    {plan.stages.map((stage) => <Card key={stage.order} title={stage.title} extra={stage.completedCount + ' / ' + stage.totalCount}>
      <List dataSource={stage.tasks} renderItem={(task) => <List.Item>
        <Link to={'/learning/tasks/' + task.id}>{task.title}</Link><Tag>{statusLabel[task.displayStatus]}</Tag>
      </List.Item>} />
    </Card>)}
  </Space>;
}
