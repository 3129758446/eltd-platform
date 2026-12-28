// 展示统计导出进度、结果下载及重试。
import { BackButton } from '../app/BackButton';
import { Button, Descriptions, Pagination, Popconfirm, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useResultExportQuery, useResultExportsQuery, useRetryResultExportMutation } from '../api/result-exports';
import { FileDownloadButton } from '../components/FileDownloadButton';
import { timeLabel } from '../learning/learning-state';
import { QueryError } from '../components/QueryError';

const route = '/admin/jobs/exports';
const states: Record<string, string> = { QUEUED: '待执行', RETRY_PENDING: '待重试', RUNNING: '生成中', SUCCEEDED: '已完成', FAILED: '导出失败' };
const reasons: Record<string, string> = { EXPORT_PERMISSION_CHANGED: '导出范围的权限已变化，请调整筛选后重新发起',
  EXPORT_LIMIT_EXCEEDED: '最多导出 50,000 条记录，请缩小筛选范围', DISPATCH_EXHAUSTED: '队列派发失败，可重试',
  PROCESSING_FAILED: '文件生成中断，可重试' };
const date = (value: string | null) => value ? timeLabel(value) : '—';
const polling = { pollingInterval: 4000, refetchOnMountOrArgChange: true };

function ExportList() {
  const [page, setPage] = useState(1);
  const result = useResultExportsQuery({ page }, polling);
  const data = result.error ? undefined : result.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space>
      <BackButton to="/admin/analytics" label="返回培训统计" />
      <Button loading={result.isFetching} onClick={result.refetch}>刷新作业</Button>
    </Space>
    <QueryError error={result.error} />
    <Table rowKey="id" dataSource={data?.items} loading={result.isFetching && !data} pagination={false} columns={[
      { title: '作业', render: (_, row) => <Link to={route + '/' + row.id}>查看导出作业</Link> },
      { title: '状态', render: (_, row) => <Tag>{states[row.status] ?? row.status}</Tag> },
      { title: '已导出记录', dataIndex: 'successCount' },
      { title: '创建时间', render: (_, row) => date(row.createdAt) },
      { title: '完成时间', render: (_, row) => date(row.finishedAt) },
    ]} />
    <Pagination current={page} total={data?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}

function ExportDetail({ id }: { id: string }) {
  const result = useResultExportQuery(id, polling);
  const [retry, retryState] = useRetryResultExportMutation();
  const job = result.error ? undefined : result.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space><BackButton to={route} label="返回导出作业" /><Button onClick={result.refetch} loading={result.isFetching}>刷新状态</Button></Space>
    <QueryError error={result.error ?? retryState.error} />
    {job && <>
      <Descriptions items={[
        { key: 'status', label: '状态', children: states[job.status] ?? job.status },
        { key: 'attempt', label: '执行轮次', children: job.attempt },
        { key: 'success', label: '已导出记录', children: job.successCount },
        { key: 'finished', label: '完成时间', children: date(job.finishedAt) },
        { key: 'expires', label: '下载有效期', children: date(job.expiresAt) },
      ]} />
      {job.failureReason && <Typography.Text type="danger">{reasons[job.failureReason] ?? '导出作业失败'}</Typography.Text>}
      {job.resultFileId && job.fileName && <FileDownloadButton file={{ id: job.resultFileId, originalName: job.fileName }} />}
      {job.status === 'SUCCEEDED' && !job.resultFileId && <Typography.Text>当前结果不可下载</Typography.Text>}
      {job.retryable && <Popconfirm title="重试本次导出？" onConfirm={async () => {
        await retry({ id, expectedAttempt: job.attempt });
      }}><Button loading={retryState.isLoading}>重试导出</Button></Popconfirm>}
    </>}
  </Space>;
}

export default function ResultExports() {
  const { id } = useParams();
  return id ? <ExportDetail key={id} id={id} /> : <ExportList />;
}
