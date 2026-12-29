// 展示计划下发进度与重试操作，通知页面重新读取计划状态。
import { Alert, Button, Card, Space, Typography } from 'antd';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { usePublishJobQuery, usePublishJobState, useRetryPublishJobMutation } from '@/api/plans';
import { useIdempotencyKey } from '@/hooks/useIdempotencyKey';
import { failureLabels, jobStatuses } from '@/training/jobs/model/publish-job-labels';
import { QueryError } from '@/components/QueryError';

// 轮询在到达终态后停止。重试沿用当前作业轮次对应的幂等键。
export function PublishProgress({ id, onStatus }: { id: string; onStatus: (status: string) => void }) {
  const cached = usePublishJobState(id).data?.status;
  const terminal = cached === 'FAILED' || cached === 'SUCCEEDED';
  const query = usePublishJobQuery(id, { pollingInterval: terminal ? 0 : 1000, refetchOnMountOrArgChange: true });
  const [retry, retryState] = useRetryPublishJobMutation();
  const keyFor = useIdempotencyKey();
  const job = query.error ? undefined : query.currentData;
  const status = job?.status;
  useEffect(() => {
    if (!status) return;
    onStatus(status);
  }, [onStatus, status]);
  return <Card title="下发进度" loading={query.isLoading}>
    <Space orientation="vertical">
      {job && <Link to={'/admin/jobs/' + id}>查看作业详情</Link>}
      <QueryError error={query.error ?? retryState.error} />
      <Button disabled={query.isFetching || retryState.isLoading} onClick={() => { void query.refetch(); }}>刷新下发进度</Button>
      {job && <>
        <Typography.Text>{jobStatuses[job.status] ?? job.status} · {job.successCount} / {job.expectedCount ?? '—'} 人</Typography.Text>
        {job.failureReason && <Alert showIcon type="error" title={failureLabels[job.failureReason] ?? job.failureReason} />}
        {job.allowedCommands.includes('RETRY') && <Button loading={retryState.isLoading} disabled={query.isFetching} onClick={async () => {
          const result = await retry({ id, expectedAttempt: job.attempt, key: keyFor(String(job.attempt)) });
          if (result.data) onStatus(result.data.status);
        }}>重试下发</Button>}
      </>}
    </Space>
  </Card>;
}
