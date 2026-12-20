import { Alert, Button, Card, Descriptions, Pagination, Popconfirm, Select, Space, Spin, Table, Tag, Typography } from 'antd';
import { useRef, useState } from 'react';
import { Link, Route, Routes, useParams } from 'react-router-dom';
import { useBatchRetryPublishJobsMutation, usePublishJobItemsQuery, usePublishJobQuery, usePublishJobsQuery,
  useRetryPublishJobMutation } from '../api/plans';
import type { PublishJob } from '../api/plans';
import { QueryError } from '../organization/fields';
import { failureLabels, jobStatuses } from './publish-job-labels';

const root = '/admin/jobs';
const statusOptions = Object.entries(jobStatuses).map(([value, label]) => ({ value, label }));
const itemOptions = [{ value: 'SUCCEEDED', label: '成功' }, { value: 'FAILED', label: '失败' }] as const;
const date = (value: string | null) => value ? new Date(value).toLocaleString() : '—';
const activeStatuses = ['QUEUED', 'RETRY_PENDING', 'RUNNING'];
const progress = ({ successCount, expectedCount }: PublishJob) => `${successCount} / ${expectedCount ?? '—'} 人`;

function JobsList() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<string>();
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [command, setCommand] = useState<{ items: { jobId: string; expectedAttempt: number }[]; key: string }>();
  const query = usePublishJobsQuery({ page, status }, { refetchOnMountOrArgChange: true, pollingInterval: 5000 });
  const [retry, state] = useBatchRetryPublishJobsMutation();
  const rows = query.error ? [] : query.currentData?.items ?? [];
  // 选择绑定执行轮次，轮询发现轮次变化后要求重新勾选。
  const chosen = rows.filter((job) => job.allowedCommands.includes('RETRY') && selected[job.id] === job.attempt);
  const submit = async (payload: NonNullable<typeof command>, checking = false) => {
    setCommand(payload);
    const result = await retry(payload);
    if (result.data) {
      setCommand(undefined);
      setSelected({});
    } else if (!checking && result.error && 'status' in result.error &&
      typeof result.error.status === 'number' && [400, 401, 403, 422].includes(result.error.status)) {
      // 入口拒绝了本次请求。核对时遇到同类错误，原请求的结果仍可能未知。
      setCommand(undefined);
    }
  };

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Typography.Title level={3}>作业任务中心</Typography.Title>
    <Space wrap>
      <Select aria-label="作业状态" placeholder="全部状态" allowClear options={statusOptions} value={status}
        onChange={(next) => { setStatus(next); setPage(1); setSelected({}); }} />
      <Button loading={query.isFetching} onClick={query.refetch}>刷新作业</Button>
      <Popconfirm title={`确认重试选中的 ${chosen.length} 个失败作业？`} onConfirm={() => submit({
        key: crypto.randomUUID(), items: chosen.map(({ id, attempt }) => ({ jobId: id, expectedAttempt: attempt })),
      })}>
        <Button type="primary" disabled={!chosen.length || Boolean(command) || state.isLoading || query.isFetching}>批量重试</Button>
      </Popconfirm>
      {command && state.error && <>
        <Button loading={state.isLoading} onClick={() => submit(command, true)}>核对批量结果</Button>
        <Popconfirm title="停止核对？已受理的作业会继续执行。" onConfirm={() => {
          setCommand(undefined);
          setSelected({});
          state.reset();
          void query.refetch();
        }}><Button disabled={state.isLoading}>停止核对</Button></Popconfirm>
      </>}
    </Space>
    <QueryError error={query.error ?? state.error} />
    {state.data && <Card title="批量重试结果" size="small">
      <Table dataSource={state.data.items} rowKey="jobId" pagination={false} columns={[
        { title: '作业', render: (_, item) => item.outcome === 'REJECTED' ? item.jobId : <Link to={root + '/' + item.jobId}>{item.jobId}</Link> },
        { title: '处理结果', render: (_, item) => item.outcome === 'REJECTED' ? item.message :
          `${item.outcome === 'ACCEPTED' ? '已受理' : '已核对原请求'} · 第 ${item.attempt} 次 · ${jobStatuses[item.status] ?? item.status}` },
      ]} />
    </Card>}
    <Table rowKey="id" pagination={false} dataSource={rows} loading={query.isLoading || query.isFetching && !query.currentData}
      rowSelection={{ selectedRowKeys: chosen.map(({ id }) => id),
        getCheckboxProps: (job) => ({ disabled: Boolean(command) || !job.allowedCommands.includes('RETRY') }),
        onChange: (_keys, checked) => setSelected(Object.fromEntries(checked.map(({ id, attempt }) => [id, attempt]))),
      }}
      columns={[
        { title: '培训计划', render: (_, job) => <Link to={root + '/' + job.id}>{job.planName}</Link> },
        { title: '作业状态', render: (_, job) => <Tag>{jobStatuses[job.status] ?? job.status}</Tag> },
        { title: '已下发', render: (_, job) => progress(job) },
        { title: '执行轮次', dataIndex: 'attempt' },
        { title: '失败原因', render: (_, job) => job.failureReason ? failureLabels[job.failureReason] ?? job.failureReason : '—' },
        { title: '创建时间', render: (_, job) => date(job.createdAt) },
      ]} />
    <Pagination current={page} total={query.error ? 0 : query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false}
      onChange={(next) => { setPage(next); setSelected({}); }} />
    {page > 1 && query.currentData && !query.isFetching && !rows.length && <Button onClick={() => { setPage(1); setSelected({}); }}>返回第一页</Button>}
  </Space>;
}

function JobDetails({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const [itemStatus, setItemStatus] = useState<'SUCCEEDED' | 'FAILED'>();
  const retryKey = useRef<{ attempt: number; key: string }>(undefined);
  const query = usePublishJobQuery(id, { refetchOnMountOrArgChange: true, pollingInterval: 5000 });
  const job = query.error ? undefined : query.currentData;
  // 作业进入终态时立即用新缓存键读取最终检查点，再停止记录轮询。
  const items = usePublishJobItemsQuery({ id, page, status: itemStatus, jobStatus: job?.status }, {
    skip: !job, refetchOnMountOrArgChange: true, pollingInterval: job && activeStatuses.includes(job.status) ? 5000 : 0,
  });
  const [retry, retryState] = useRetryPublishJobMutation();
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Link to={root}>返回作业任务中心</Link>
    <QueryError error={query.error ?? retryState.error} />
    <Button onClick={() => {
      void query.refetch();
      if (!items.isUninitialized) void items.refetch();
    }} loading={query.isFetching || items.isFetching}>刷新作业</Button>
    {!job && query.isLoading && <Spin />}
    {job && <>
      <Typography.Title level={3}>{job.planName}</Typography.Title>
      <Link to={'/admin/plans/' + job.planId}>查看培训计划</Link>
      <Descriptions items={[
        { key: 'state', label: '作业状态', children: jobStatuses[job.status] ?? job.status },
        { key: 'attempt', label: '执行轮次', children: job.attempt },
        { key: 'success', label: '已下发', children: progress(job) },
        { key: 'failed', label: '失败人数', children: job.failedCount },
        { key: 'start', label: '开始时间', children: date(job.startedAt) },
        { key: 'finish', label: '结束时间', children: date(job.finishedAt) },
      ]} />
      {job.failureReason && <Alert showIcon type="error" title={failureLabels[job.failureReason] ?? job.failureReason} />}
      {job.allowedCommands.includes('RETRY') && <Popconfirm title="确认重试该作业？" onConfirm={async () => {
        if (retryKey.current?.attempt !== job.attempt) retryKey.current = { attempt: job.attempt, key: crypto.randomUUID() };
        const result = await retry({ id, expectedAttempt: job.attempt, key: retryKey.current.key });
        if (result.error) void query.refetch();
      }}><Button type="primary" loading={retryState.isLoading}>重试作业</Button></Popconfirm>}
      <Card title="成员执行记录">
        <Space orientation="vertical" style={{ width: '100%' }}>
          <Select aria-label="执行结果" placeholder="全部执行结果" allowClear options={[...itemOptions]} value={itemStatus}
            onChange={(next) => { setItemStatus(next); setPage(1); }} />
          <QueryError error={items.error} />
          <Table rowKey="id" dataSource={items.error ? [] : items.currentData?.items} loading={items.isFetching}
            pagination={false} columns={[
              { title: '成员记录 ID', dataIndex: 'itemKey' },
              { title: '执行结果', render: (_, item) => item.status === 'SUCCEEDED' ? '成功' : '失败' },
              { title: '错误原因', render: (_, item) => item.errorCode ? failureLabels[item.errorCode] ?? item.errorCode : '—' },
              { title: '更新时间', render: (_, item) => date(item.updatedAt) },
            ]} />
          <Pagination current={page} total={items.error ? 0 : items.currentData?.total ?? 0} pageSize={20}
            showSizeChanger={false} onChange={setPage} />
        </Space>
      </Card>
    </>}
  </Space>;
}

function JobRoute() {
  const { id = '' } = useParams();
  return <JobDetails key={id} id={id} />;
}

export default function Jobs() {
  return <Routes>
    <Route index element={<JobsList />} />
    <Route path=":id" element={<JobRoute />} />
  </Routes>;
}
