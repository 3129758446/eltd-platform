// 列出计划下发作业，按状态筛选并处理批量重试。
import { Button, Card, Pagination, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBatchRetryPublishJobsMutation, usePublishJobsQuery } from '../../../api/plans';
import { QueryError } from '../../../components/QueryError';
import { timeLabel } from '../../../utils/date-time';
import { publishJobPolling, publishJobsPath, publishProgress, statusOptions } from '../model/publish-job-display';
import { failureLabels, jobStatuses } from '../model/publish-job-labels';

export default function PublishJobListPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<string>();
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [command, setCommand] = useState<{ items: { jobId: string; expectedAttempt: number }[]; key: string }>();
  const query = usePublishJobsQuery({ page, status }, publishJobPolling);
  const submitting = useRef(false);
  const [retry, state] = useBatchRetryPublishJobsMutation();
  const rows = query.error ? [] : query.currentData?.items ?? [];
  // 选择绑定执行轮次，轮询发现轮次变化后要求重新勾选。
  const chosen = rows.filter((job) => job.allowedCommands.includes('RETRY') && selected[job.id] === job.attempt);
  const submit = async (payload: NonNullable<typeof command>, checking = false) => {
    // 一次确认只发送一个批量请求，核对时继续使用原命令和幂等键。
    if (submitting.current) return;
    submitting.current = true;
    setCommand(payload);
    const result = await retry(payload).finally(() => { submitting.current = false; });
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
      <Popconfirm title={`确认重试选中的 ${chosen.length} 个失败作业？`} onConfirm={() => {
        // 确认框打开期间轮询可能已使选中轮次失效。
        if (chosen.length && !query.isFetching) return submit({
          key: crypto.randomUUID(), items: chosen.map(({ id, attempt }) => ({ jobId: id, expectedAttempt: attempt })),
        });
      }}>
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
        { title: '作业', render: (_, item) => item.outcome === 'REJECTED' ? item.jobId : <Link to={publishJobsPath + '/' + item.jobId}>{item.jobId}</Link> },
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
        { title: '培训计划', render: (_, job) => <Link to={publishJobsPath + '/' + job.id}>{job.planName}</Link> },
        { title: '作业状态', render: (_, job) => <Tag>{jobStatuses[job.status] ?? job.status}</Tag> },
        { title: '已下发', render: (_, job) => publishProgress(job) },
        { title: '执行轮次', dataIndex: 'attempt' },
        { title: '失败原因', render: (_, job) => job.failureReason ? failureLabels[job.failureReason] ?? job.failureReason : '—' },
        { title: '创建时间', render: (_, job) => timeLabel(job.createdAt) },
      ]} />
    <Pagination current={page} total={query.error ? 0 : query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false}
      onChange={(next) => { setPage(next); setSelected({}); }} />
    {page > 1 && query.currentData && !query.isFetching && !rows.length && <Button onClick={() => { setPage(1); setSelected({}); }}>返回第一页</Button>}
  </Space>;
}
