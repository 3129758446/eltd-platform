// 展示本人或授权员工的培训档案，并在权限失效时返回员工列表。
import { Button, Drawer, Pagination, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useTrainingProfileQuery } from '../../api/profile';
import { BackButton } from '../../app/BackButton';
import { QueryError } from '../../components/QueryError';
import { Evidence } from '../components/ProfileTaskEvidence';
import { timeLabel } from '../../utils/date-time';
import { statusLabel } from '../model/learning-state';
import { refreshOnOpen, dateLabel } from '../model/profile-display';

const employeeList = '/admin/organization?tab=employees';

// 等待权限复验期间隐藏旧档案，避免短暂展示已无权读取的内容。
function Profile({ employeeId }: { employeeId?: string }) {
  const [page, setPage] = useState(1);
  const [planId, setPlanId] = useState<string>();
  const query = useTrainingProfileQuery({ employeeId, page }, refreshOnOpen);
  // 请求正在复验权限时先隐藏旧档案和证据，避免先闪现历史数据再提示 403。
  const data = query.error || query.isFetching ? undefined : query.currentData;
  const selected = data?.items.find(({ plan }) => plan.id === planId);
  // 旧链接或权限变更后，回到仍可访问的员工列表。
  if (employeeId && !query.isFetching && query.error && 'status' in query.error && query.error.status === 403) {
    return <Navigate to={employeeList} replace />;
  }
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <BackButton to={employeeId ? employeeList : '/learning'}
        label={employeeId ? '返回员工列表' : '返回我的培训'} />
      <Button loading={query.isFetching} onClick={query.refetch}>刷新档案</Button>
    </Space>
    <Typography.Title level={3}>{employeeId ? data ? data.employeeName + ' · 培训档案' : '员工培训档案' : '我的培训档案'}</Typography.Title>
    <QueryError error={query.error} />
    <Table rowKey={({ plan }) => plan.id} dataSource={data?.items} loading={query.isFetching} pagination={false}
      columns={[
        { title: '培训计划', render: (_, { plan }) => plan.name },
        { title: '类型', render: (_, { plan }) => plan.mode === 'QUICK' ? '快速培训' : '阶段培养' },
        { title: '状态', render: (_, { plan }) => <Tag>{statusLabel[plan.outcome ?? plan.status]}</Tag> },
        { title: '进度', render: (_, { plan }) => `${plan.completedCount} / ${plan.totalCount}` },
        { title: '培训截止', render: (_, { plan }) => timeLabel(plan.dueAt) },
        { title: '结果记录时间', render: (_, row) => dateLabel(row.recordedAt) },
        { title: '已完成培训', render: (_, row) => row.completedTags.length ?
          <Space wrap>{row.completedTags.map((tag) => <Tag key={tag}>{tag}</Tag>)}</Space> : '—' },
        { title: '证据', render: (_, { plan }) => <Button type="link" onClick={() => setPlanId(plan.id)}>查看任务证据</Button> },
      ]} />
    <Pagination current={page} total={data?.total ?? 0} pageSize={20} showSizeChanger={false}
      onChange={(value) => { setPlanId(undefined); setPage(value); }} />
    {selected && <Drawer title={selected.plan.name + ' · 任务证据'} open size="large" onClose={() => setPlanId(undefined)}>
      <Evidence key={selected.plan.id} employeeId={employeeId} planId={selected.plan.id} />
    </Drawer>}
  </Space>;
}

export default function TrainingProfile() {
  const { employeeId } = useParams();
  return <Profile key={employeeId ?? 'self'} employeeId={employeeId} />;
}
