// 提供员工导入作业列表、上传和失败报告操作。
import { BackButton } from '../app/BackButton';
import { Button, Descriptions, Pagination, Popconfirm, Space, Table, Tag, Typography, Upload } from 'antd';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useCreateEmployeeImportMutation, useDownloadEmployeeTemplateMutation, useEmployeeImportQuery, useEmployeeImportsQuery,
  useRetryEmployeeImportMutation, useUploadEmployeeWorkbookMutation } from '../api/employee-import';
import { timeLabel } from '../learning/learning-state';
import { FileDownloadButton } from '../components/FileDownloadButton';
import { QueryError } from '../components/QueryError';

const route = '/admin/jobs/imports';
const polling = { refetchOnMountOrArgChange: true, pollingInterval: 4000 };
const states: Record<string, string> = { QUEUED: '待执行', RETRY_PENDING: '待重试', RUNNING: '导入中', SUCCEEDED: '已完成',
  PARTIAL_SUCCESS: '部分成功', FAILED: '导入失败' };
const reasons: Record<string, string> = { IMPORT_ROWS_INVALID: '所有行校验失败，请下载明细后修正',
  IMPORT_PERMISSION_CHANGED: '员工管理权限已经变化', IMPORT_INPUT_UNAVAILABLE: '源文件不可用，请重新上传',
  PROCESSING_FAILED: '导入处理异常，可重试的作业将从已完成行继续', DISPATCH_EXHAUSTED: '队列派发失败' };

function ImportList() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [file, setFile] = useState<File>();
  const [submitting, setSubmitting] = useState(false);
  const command = useRef<{ fileId: string; key: string }>(undefined);
  const [template, templateState] = useDownloadEmployeeTemplateMutation();
  const [upload, uploadState] = useUploadEmployeeWorkbookMutation();
  const [submit, submitState] = useCreateEmployeeImportMutation();
  const jobs = useEmployeeImportsQuery({ page }, polling);
  const result = jobs.error ? undefined : jobs.currentData;
  const start = async () => {
    if (!file || submitting) return;
    setSubmitting(true);
    try {
      if (!command.current) {
        const result = await upload(file);
        if (!result.data) return;
        // 文件与幂等键一起保留，提交响应丢失时核对同一作业。
        command.current = { fileId: result.data.id, key: crypto.randomUUID() };
      }
      const result = await submit(command.current);
      if (result.data) navigate(route + '/' + result.data.jobId);
    } finally { setSubmitting(false); }
  };
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Typography.Paragraph>使用模板填写员工工号、姓名、部门和岗位。支持 XLSX 文件，最多 5 MiB、5000 行。</Typography.Paragraph>
    <Space wrap>
      <Button loading={templateState.isLoading} onClick={() => { void template(); }}>下载员工导入模板</Button>
      <Upload accept=".xlsx" showUploadList={false} disabled={submitting} beforeUpload={(next) => {
        command.current = undefined;
        setFile(next);
        uploadState.reset();
        submitState.reset();
        return false;
      }}><Button disabled={submitting}>选择 Excel 文件</Button></Upload>
      {file && <Typography.Text>{file.name}</Typography.Text>}
      <Button type="primary" disabled={!file} loading={submitting} onClick={start}>开始导入</Button>
      <Button loading={jobs.isFetching} onClick={jobs.refetch}>刷新作业</Button>
    </Space>
    <QueryError error={templateState.error ?? uploadState.error ?? submitState.error ?? jobs.error} />
    <Table rowKey="id" dataSource={result?.items} pagination={false} loading={jobs.isFetching && !result} columns={[
      { title: '导入文件', render: (_, row) => <Link to={route + '/' + row.id}>{row.fileName}</Link> },
      { title: '创建人', dataIndex: 'requesterName' },
      { title: '状态', render: (_, row) => <Tag>{states[row.status] ?? row.status}</Tag> },
      { title: '成功', dataIndex: 'successCount' },
      { title: '失败', dataIndex: 'failedCount' },
      { title: '创建时间', render: (_, row) => timeLabel(row.createdAt) },
      { title: '完成时间', render: (_, row) => row.finishedAt ? timeLabel(row.finishedAt) : '—' },
    ]} />
    <Pagination current={page} pageSize={20} total={result?.total ?? 0} onChange={setPage} showSizeChanger={false} />
  </Space>;
}

function ImportDetail({ id }: { id: string }) {
  const query = useEmployeeImportQuery(id, polling);
  const [retry, retryState] = useRetryEmployeeImportMutation();
  const job = query.error ? undefined : query.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space><BackButton to={route} label="返回员工导入" /><Button loading={query.isFetching} onClick={query.refetch}>刷新作业</Button></Space>
    <QueryError error={query.error ?? retryState.error} />
    {job && <>
      <Descriptions items={[
        { key: 'file', label: '导入文件', children: job.fileName },
        { key: 'user', label: '创建人', children: job.requesterName },
        { key: 'status', label: '状态', children: states[job.status] ?? job.status },
        { key: 'attempt', label: '执行轮次', children: job.attempt },
        { key: 'total', label: '总行数', children: job.expectedCount ?? '—' },
        { key: 'success', label: '成功', children: job.successCount },
        { key: 'failed', label: '失败', children: job.failedCount },
        { key: 'finished', label: '完成时间', children: job.finishedAt ? timeLabel(job.finishedAt) : '—' },
      ]} />
      {job.failureReason && <Typography.Text type="danger">{reasons[job.failureReason] ?? '导入作业失败'}</Typography.Text>}
      {job.errorFileId && <FileDownloadButton file={{ id: job.errorFileId, originalName: '员工导入失败明细.xlsx' }} />}
      {job.retryable && <Popconfirm title="重试本次导入？" onConfirm={async () => {
        await retry({ id, expectedAttempt: job.attempt });
      }}><Button loading={retryState.isLoading}>重试导入</Button></Popconfirm>}
    </>}
  </Space>;
}

export default function EmployeeImports() {
  const { id } = useParams();
  return id ? <ImportDetail key={id} id={id} /> : <ImportList />;
}
