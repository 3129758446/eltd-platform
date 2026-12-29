// 负责模板下载、选择工作簿以及上传后提交同一个导入命令。
import { Button, Space, Typography, Upload } from 'antd';
import { useRef, useState } from 'react';
import { useCreateEmployeeImportMutation, useDownloadEmployeeTemplateMutation } from '@/api/employee-import';
import { useUploadFileMutation } from '@/api/files';
import { QueryError } from '@/components/QueryError';

export function EmployeeImportUpload({ refreshing, refresh, listError, onCreated }: {
  refreshing: boolean; refresh: () => unknown; listError: unknown; onCreated: (id: string) => void;
}) {
  const [file, setFile] = useState<File>();
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const command = useRef<{ fileId: string; key: string }>(undefined);
  const [template, templateState] = useDownloadEmployeeTemplateMutation();
  const [upload, uploadState] = useUploadFileMutation();
  const [submit, submitState] = useCreateEmployeeImportMutation();
  const start = async () => {
    // 使用同步锁阻止重复点击在状态重绘之前再次上传和提交。
    if (!file || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    try {
      if (!command.current) {
        const result = await upload({ file, purpose: 'EMPLOYEE_IMPORT' });
        if (!result.data) return;
        // 文件与幂等键一起保留，提交响应丢失时核对同一作业。
        command.current = { fileId: result.data.id, key: crypto.randomUUID() };
      }
      const result = await submit(command.current);
      if (result.data) onCreated(result.data.jobId);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };
  return <>
    <Typography.Paragraph>使用模板填写员工工号、姓名、部门和岗位。支持 XLSX 文件，最多 5 MiB、5000 行。</Typography.Paragraph>
    <Space wrap>
      <Button loading={templateState.isLoading} onClick={() => { void template(); }}>下载员工导入模板</Button>
      <Upload accept=".xlsx" showUploadList={false} disabled={submitting} beforeUpload={(next) => {
        if (inFlight.current) return Upload.LIST_IGNORE;
        command.current = undefined;
        setFile(next);
        uploadState.reset();
        submitState.reset();
        return false;
      }}><Button disabled={submitting}>选择 Excel 文件</Button></Upload>
      {file && <Typography.Text>{file.name}</Typography.Text>}
      <Button type="primary" disabled={!file || submitting} loading={submitting} onClick={start}>开始导入</Button>
      <Button loading={refreshing} onClick={refresh}>刷新作业</Button>
    </Space>
    <QueryError error={templateState.error ?? uploadState.error ?? submitState.error ?? listError} />
  </>;
}
