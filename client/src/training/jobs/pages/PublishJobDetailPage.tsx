// 展示计划下发作业的轮次和成员检查点，并提供单条重试。
import { Alert, Button, Card, Descriptions, Pagination, Popconfirm, Select, Space, Spin, Table, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { usePublishJobItemsQuery, usePublishJobQuery, useRetryPublishJobMutation } from '../../../api/plans';
import { JobToolbar } from '../../../components/JobToolbar';
import { QueryError } from '../../../components/QueryError';
import { timeLabel } from '../../../utils/date-time';
import { useIdempotencyKey } from '../../../hooks/useIdempotencyKey';
import { activeStatuses, itemOptions, publishJobPolling, publishJobsPath, publishProgress } from '../model/publish-job-display';
import { failureLabels, jobStatuses } from '../model/publish-job-labels';

function PublishJobDetail({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const [itemStatus, setItemStatus] = useState<'SUCCEEDED' | 'FAILED'>();
  const keyFor = useIdempotencyKey();
  const query = usePublishJobQuery(id, publishJobPolling);
  const job = query.error ? undefined : query.currentData;
  // 作业进入终态时立即用新缓存键读取最终检查点，再停止记录轮询。
  const items = usePublishJobItemsQuery({ id, page, status: itemStatus, jobStatus: job?.status }, {
    skip: !job, refetchOnMountOrArgChange: true, pollingInterval: job && activeStatuses.includes(job.status) ? 5000 : 0,
  });
  const [retry, retryState] = useRetryPublishJobMutation();
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <JobToolbar backTo={publishJobsPath} backLabel="返回作业任务中心" refreshing={query.isFetching || items.isFetching} onRefresh={() => {
      void query.refetch();
      if (!items.isUninitialized) void items.refetch();
    }} />
    <QueryError error={query.error ?? retryState.error} />
    {!job && query.isLoading && <Spin />}
    {job && <>
      <Typography.Title level={3}>{job.planName}</Typography.Title>
      <Link to={'/admin/plans/' + job.planId}>查看培训计划</Link>
      <Descriptions items={[
        { key: 'state', label: '作业状态', children: jobStatuses[job.status] ?? job.status },
        { key: 'attempt', label: '执行轮次', children: job.attempt },
        { key: 'success', label: '已下发', children: publishProgress(job) },
        { key: 'failed', label: '失败人数', children: job.failedCount },
        { key: 'start', label: '开始时间', children: timeLabel(job.startedAt) },
        { key: 'finish', label: '结束时间', children: timeLabel(job.finishedAt) },
      ]} />
      {job.failureReason && <Alert showIcon type="error" title={failureLabels[job.failureReason] ?? job.failureReason} />}
      {job.allowedCommands.includes('RETRY') && <Popconfirm title="确认重试该作业？" onConfirm={async () => {
        // 当前轮次的多个尝试使用同一幂等键，由服务端核对原命令。
        const result = await retry({ id, expectedAttempt: job.attempt, key: keyFor(String(job.attempt)) });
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
              { title: '更新时间', render: (_, item) => timeLabel(item.updatedAt) },
            ]} />
          <Pagination current={page} total={items.error ? 0 : items.currentData?.total ?? 0} pageSize={20}
            showSizeChanger={false} onChange={setPage} />
        </Space>
      </Card>
    </>}
  </Space>;
}

export default function PublishJobDetailPage() {
  const { id } = useParams();
  return id ? <PublishJobDetail key={id} id={id} /> : null;
}
