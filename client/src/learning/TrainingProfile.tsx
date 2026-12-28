// 显示本人或授权员工的培训档案与证据。
import { BackButton } from '../app/BackButton';
import { Button, Drawer, List, Modal, Pagination, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useTrainingProfileQuery, useTrainingProfileTasksQuery, useTrainingProfileSubmissionsQuery } from '../api/profile';
import { QueryError } from '../components/QueryError';
import { statusLabel, timeLabel } from './learning-state';
import { FileDownloadButton } from '../components/FileDownloadButton';

const refreshOnOpen = { refetchOnMountOrArgChange: true } as const;
const dateLabel = (date: string | null) => date ? timeLabel(date) : '—';
const employeeList = '/admin/organization?tab=employees';

function Submissions({ employeeId, planId, task, close }: { employeeId?: string; planId: string;
  task: { id: string; title: string }; close: () => void }) {
  const [page, setPage] = useState(1);
  const query = useTrainingProfileSubmissionsQuery({ employeeId, planId, taskId: task.id, page }, refreshOnOpen);
  const data = query.error || query.isFetching ? undefined : query.currentData;
  return <Modal title={task.title + ' · 提交与审核'} open footer={null} onCancel={close}>
    <QueryError error={query.error} />
    <List dataSource={data?.items} loading={query.isFetching} renderItem={(item) => <List.Item>
      <Space orientation="vertical">
        <Typography.Text strong>第 {item.attemptNo} 次提交 · {timeLabel(item.submittedAt)}</Typography.Text>
        <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{item.content}</Typography.Paragraph>
        {item.attachment && <FileDownloadButton file={item.attachment} />}
        {item.review && <Space wrap>
          <Tag>{item.review.decision === 'APPROVE' ? '已通过' : '已退回'}</Tag>
          <Typography.Text>审核人 {item.review.reviewerName}</Typography.Text>
          <Typography.Text>{timeLabel(item.review.reviewedAt)} {item.review.reason}</Typography.Text>
        </Space>}
      </Space>
    </List.Item>} />
    <Pagination current={page} total={data?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Modal>;
}

function Evidence({ employeeId, planId }: { employeeId?: string; planId: string }) {
  const [page, setPage] = useState(1);
  const [task, setTask] = useState<{ id: string; title: string }>();
  const query = useTrainingProfileTasksQuery({ employeeId, planId, page }, refreshOnOpen);
  const data = query.error || query.isFetching ? undefined : query.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Button onClick={query.refetch} loading={query.isFetching}>刷新证据</Button>
    <QueryError error={query.error} />
    <Table rowKey="id" dataSource={data?.items} pagination={false} loading={query.isFetching} columns={[
      { title: '任务', dataIndex: 'title' }, { title: '课程版本', render: (_, row) => row.courseTitle ?? '—' },
      { title: '执行状态', render: (_, row) => statusLabel[row.status] ?? row.status },
      { title: '完成时间', render: (_, row) => dateLabel(row.completedAt) },
      { title: '实践记录', render: (_, row) => row.submissionCount ?
        <Button type="link" onClick={() => setTask(row)}>查看提交与审核</Button> : '—' },
    ]} />
    <Pagination current={page} total={data?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    {task && data?.items.some(({ id }) => id === task.id) &&
      <Submissions employeeId={employeeId} planId={planId} task={task} close={() => setTask(undefined)} />}
  </Space>;
}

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
