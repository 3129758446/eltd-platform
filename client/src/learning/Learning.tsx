// 提供员工学习首页、培训计划详情和阅读或实践任务页面。
import { BackButton } from '../app/BackButton';
import { Alert, Button, Card, Descriptions, Input, List, Modal, Pagination, Progress, Space, Spin, Table, Tag, Typography, Upload } from 'antd';
import { useContext, useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Link, useBlocker, useParams } from 'react-router-dom';
import { useChangeLearningTaskMutation, useLearnerPlanQuery, useLearnerPlansQuery, useLearnerSubmissionsQuery,
  useLearnerTaskQuery, useSubmitPracticeMutation, useUploadPracticeMutation } from '../api/learning';
import type { LearnerPlan, Submission } from '../api/learning';
import { QueryError } from '../components/QueryError';
import { WorkspaceDraftContext } from '../workspace-draft';
import { FileDownloadButton } from '../components/FileDownloadButton';
import { useIdempotencyKey } from '../hooks/useIdempotencyKey';
import { statusLabel, timeLabel, useBoundary } from './learning-state';

function ProgressValue({ completedCount, totalCount }: Pick<LearnerPlan, 'completedCount' | 'totalCount'>) {
  return <Progress percent={totalCount ? Math.round(100 * completedCount / totalCount) : 0}
    format={() => completedCount + ' / ' + totalCount} />;
}

export function MyPlans() {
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

export function PlanDetails() {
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

function History({ records }: { records: Submission[] }) {
  return <Card title="实践提交记录">
    <List dataSource={records} renderItem={(record) => <List.Item>
      <Space orientation="vertical">
        <Typography.Text strong>第 {record.attemptNo} 次提交 · {timeLabel(record.submittedAt)}</Typography.Text>
        <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{record.content}</Typography.Paragraph>
        {record.attachment && <FileDownloadButton file={record.attachment} />}
        {record.review && <Typography.Text>{record.review.decision === 'APPROVE' ? '已通过' : '已退回'} {record.review.reason}</Typography.Text>}
      </Space>
    </List.Item>} />
  </Card>;
}

function TaskDetails({ id }: { id: string }) {
  const result = useLearnerTaskQuery(id, { refetchOnMountOrArgChange: true });
  const task = result.error ? undefined : result.currentData;
  const [historyPage, setHistoryPage] = useState(1);
  const history = useLearnerSubmissionsQuery({ id, page: historyPage }, { skip: task?.type !== 'PRACTICE', refetchOnMountOrArgChange: true });
  const [change, changing] = useChangeLearningTaskMutation();
  const [submit, submitting] = useSubmitPracticeMutation();
  const [upload, uploading] = useUploadPracticeMutation();
  const [content, setContent] = useState('');
  const [attachment, setAttachment] = useState<{ id: string; originalName: string }>();
  const workspace = useContext(WorkspaceDraftContext);
  const dirty = Boolean(content || attachment);
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    (workspace?.isDirty() ?? dirty) && currentLocation.pathname !== nextLocation.pathname);
  const keyFor = useIdempotencyKey();
  useBoundary(task, result.refetch);
  useEffect(() => {
    workspace?.setDirty(dirty);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => { workspace?.setDirty(false); window.removeEventListener('beforeunload', warn); };
  }, [dirty, workspace]);
  const leavePrompt = <Modal open={blocker.state === 'blocked'} title="放弃未提交的实践内容？"
    onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()} />;
  const refreshAfterConflict = (error: unknown) => {
    if (typeof error === 'object' && error !== null && 'status' in error && error.status === 409) {
      void result.refetch();
    }
  };
  const back = task
    ? <BackButton to={'/learning/plans/' + task.planId} label="返回培训计划" />
    : <BackButton to="/learning" label="返回我的培训" />;
  if (result.error) return <Space orientation="vertical">
    {back}
    <QueryError error={result.error} />
    <Button onClick={() => { void result.refetch(); }} loading={result.isFetching}>重试加载任务</Button>
    {leavePrompt}
  </Space>;
  if (!task || result.isFetching) return <Space orientation="vertical" align="start">
    {back}
    <Spin />
    {leavePrompt}
  </Space>;
  const busy = changing.isLoading || submitting.isLoading || uploading.isLoading;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {back}
    <Typography.Title level={3}>{task.title} <Tag>{statusLabel[task.displayStatus]}</Tag></Typography.Title>
    <ProgressValue {...task} />
    {task.lockedReason && <Alert type="warning" showIcon title={task.lockedReason} />}
    <QueryError error={changing.error ?? submitting.error ?? uploading.error ?? history.error} />
    {task.resource && <Card title={task.resource.title}>
      <ReactMarkdown skipHtml>{task.resource.content}</ReactMarkdown>
      {task.resource.files.map((file) => <FileDownloadButton key={file.id} file={file} />)}
    </Card>}
    {task.practice && <Descriptions items={[
      { key: 'instructions', label: '实践说明', children: task.practice.instructions },
      { key: 'acceptance', label: '验收标准', children: task.practice.acceptanceCriteria },
    ]} />}
    {task.allowedCommands.includes('START') && <Button type="primary" disabled={busy} onClick={async () => {
      const { error } = await change({ id, revision: task.revision, action: 'start' });
      refreshAfterConflict(error);
    }}>开始任务</Button>}
    {task.allowedCommands.includes('COMPLETE') && <Button type="primary" disabled={busy} onClick={async () => {
      const { error } = await change({ id, revision: task.revision, action: 'complete', key: keyFor('read:' + task.revision) });
      refreshAfterConflict(error);
    }}>确认阅读完成</Button>}
    {(dirty || task.allowedCommands.includes('SUBMIT_PRACTICE')) && <Card title="提交实践成果">
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Input.TextArea aria-label="实践成果说明" value={content} maxLength={10000} rows={5} disabled={busy}
          onChange={(event) => setContent(event.target.value)} />
        {attachment && <Space>{attachment.originalName}<Button disabled={busy} onClick={() => setAttachment(undefined)}>移除</Button></Space>}
        <Upload accept=".pdf,.png,.jpg,.jpeg" showUploadList={false} disabled={busy || !task.allowedCommands.includes('SUBMIT_PRACTICE')}
          beforeUpload={(file) => {
            void upload(file).then((response) => { if (response.data) setAttachment(response.data); });
            return Upload.LIST_IGNORE;
          }}><Button disabled={busy || !task.allowedCommands.includes('SUBMIT_PRACTICE')}>上传实践附件</Button></Upload>
        <Button type="primary" loading={submitting.isLoading} disabled={busy || !content.trim() || !task.allowedCommands.includes('SUBMIT_PRACTICE')}
          onClick={async () => {
            const response = await submit({ id, revision: task.revision, content, attachmentId: attachment?.id,
              key: keyFor(JSON.stringify([task.revision, content, attachment?.id])) });
            if (response.data) { setContent(''); setAttachment(undefined); setHistoryPage(1); }
            else refreshAfterConflict(response.error);
          }}>提交成果</Button>
      </Space>
    </Card>}
    {task.type === 'PRACTICE' && !history.error && history.currentData && <>
      <History records={history.currentData.items} />
      <Pagination current={historyPage} total={history.currentData.total} pageSize={20} showSizeChanger={false} onChange={setHistoryPage} />
    </>}
    {leavePrompt}
  </Space>;
}

export function TaskRoute() {
  const { id = '' } = useParams();
  return <TaskDetails key={id} id={id} />;
}

