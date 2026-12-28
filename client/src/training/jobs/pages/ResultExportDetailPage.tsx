// 查看导出轮次、有效期和受控下载，并处理导出重试。
import { Button, Descriptions, Popconfirm, Space, Typography } from 'antd';
import { useParams } from 'react-router-dom';
import { useResultExportQuery, useRetryResultExportMutation } from '../../../api/result-exports';
import { FileDownloadButton } from '../../../components/FileDownloadButton';
import { JobToolbar } from '../../../components/JobToolbar';
import { QueryError } from '../../../components/QueryError';
import { resultExportPolling, resultExportFailureReasons, resultExportDate, resultExportsPath, resultExportStates } from '../model/result-export-display';

function ResultExportDetail({ id }: { id: string }) {
  const result = useResultExportQuery(id, resultExportPolling);
  const [retry, retryState] = useRetryResultExportMutation();
  // 作业接口拒绝访问时，立即移除旧结果与下载按钮。
  const job = result.error ? undefined : result.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <JobToolbar backTo={resultExportsPath} backLabel="返回导出作业" refreshLabel="刷新状态"
      refreshing={result.isFetching} onRefresh={result.refetch} />
    <QueryError error={result.error ?? retryState.error} />
    {job && <>
      <Descriptions items={[
        { key: 'status', label: '状态', children: resultExportStates[job.status] ?? job.status },
        { key: 'attempt', label: '执行轮次', children: job.attempt },
        { key: 'success', label: '已导出记录', children: job.successCount },
        { key: 'finished', label: '完成时间', children: resultExportDate(job.finishedAt) },
        { key: 'expires', label: '下载有效期', children: resultExportDate(job.expiresAt) },
      ]} />
      {job.failureReason && <Typography.Text type="danger">{resultExportFailureReasons[job.failureReason] ?? '导出作业失败'}</Typography.Text>}
      {job.resultFileId && job.fileName && <FileDownloadButton file={{ id: job.resultFileId, originalName: job.fileName }} />}
      {job.status === 'SUCCEEDED' && !job.resultFileId && <Typography.Text>当前结果不可下载</Typography.Text>}
      {job.retryable && <Popconfirm title="重试本次导出？" onConfirm={async () => {
        await retry({ id, expectedAttempt: job.attempt });
      }}><Button loading={retryState.isLoading}>重试导出</Button></Popconfirm>}
    </>}
  </Space>;
}

export default function ResultExportDetailPage() {
  const { id } = useParams();
  return id ? <ResultExportDetail key={id} id={id} /> : null;
}
