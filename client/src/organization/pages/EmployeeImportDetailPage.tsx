// 展示指定导入作业的当前轮次、进度、失败报告和重试入口。
import { Button, Descriptions, Popconfirm, Space, Typography } from 'antd';
import { useParams } from 'react-router-dom';
import { useEmployeeImportQuery, useRetryEmployeeImportMutation } from '../../api/employee-import';
import { BackButton } from '../../app/BackButton';
import { FileDownloadButton } from '../../components/FileDownloadButton';
import { QueryError } from '../../components/QueryError';
import { timeLabel } from '../../date-time';
import { importFailureReasons, importJobPolling, importJobsPath, importJobStates } from '../model/employee-import-display';

function ImportDetail({ id }: { id: string }) {
  const query = useEmployeeImportQuery(id, importJobPolling);
  const [retry, retryState] = useRetryEmployeeImportMutation();
  // 查询权限变更后隐藏缓存中的作业和文件，不继续显示上次响应。
  const job = query.error ? undefined : query.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space><BackButton to={importJobsPath} label="返回员工导入" /><Button loading={query.isFetching} onClick={query.refetch}>刷新作业</Button></Space>
    <QueryError error={query.error ?? retryState.error} />
    {job && <>
      <Descriptions items={[
        { key: 'file', label: '导入文件', children: job.fileName },
        { key: 'user', label: '创建人', children: job.requesterName },
        { key: 'status', label: '状态', children: importJobStates[job.status] ?? job.status },
        { key: 'attempt', label: '执行轮次', children: job.attempt },
        { key: 'total', label: '总行数', children: job.expectedCount ?? '—' },
        { key: 'success', label: '成功', children: job.successCount },
        { key: 'failed', label: '失败', children: job.failedCount },
        { key: 'finished', label: '完成时间', children: job.finishedAt ? timeLabel(job.finishedAt) : '—' },
      ]} />
      {job.failureReason && <Typography.Text type="danger">{importFailureReasons[job.failureReason] ?? '导入作业失败'}</Typography.Text>}
      {job.errorFileId && <FileDownloadButton file={{ id: job.errorFileId, originalName: '员工导入失败明细.xlsx' }} />}
      {job.retryable && <Popconfirm title="重试本次导入？" onConfirm={async () => {
        await retry({ id, expectedAttempt: job.attempt });
      }}><Button loading={retryState.isLoading}>重试导入</Button></Popconfirm>}
    </>}
  </Space>;
}

export default function EmployeeImportDetailPage() {
  const { id } = useParams();
  return id ? <ImportDetail key={id} id={id} /> : null;
}
