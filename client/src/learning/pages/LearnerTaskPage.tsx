// 处理员工的阅读、实践、附件提交和截止刷新。
import ReactMarkdown from 'react-markdown';
import { Alert, Button, Card, Descriptions, Input, Modal, Pagination, Space, Spin, Tag, Typography, Upload } from 'antd';
import { useContext, useEffect, useState } from 'react';
import { useBlocker, useParams } from 'react-router-dom';
import {
  useChangeLearningTaskMutation,
  useLearnerSubmissionsQuery,
  useLearnerTaskQuery,
  useSubmitPracticeMutation,
} from '@/api/learning';
import { useUploadFileMutation } from '@/api/files';
import type { FileInfo } from '@/api/files';
import { BackButton } from '@/app/BackButton';
import { FileDownloadButton } from '@/components/FileDownloadButton';
import { QueryError } from '@/components/QueryError';
import { useIdempotencyKey } from '@/hooks/useIdempotencyKey';
import { WorkspaceDraftContext } from '@/app/workspace-draft';
import { ProgressValue } from '../components/LearningProgress';
import { History } from '../components/PracticeSubmissionHistory';
import { statusLabel, useBoundary } from '../model/learning-state';

// 操作入口以服务端的允许命令为准，截止刷新后仍保留未提交的文本。
function TaskDetails({ id }: { id: string }) {
  const result = useLearnerTaskQuery(id, { refetchOnMountOrArgChange: true });
  const task = result.error ? undefined : result.currentData;
  const [historyPage, setHistoryPage] = useState(1);
  const history = useLearnerSubmissionsQuery({ id, page: historyPage }, { skip: task?.type !== 'PRACTICE', refetchOnMountOrArgChange: true });
  const [change, changing] = useChangeLearningTaskMutation();
  const [submit, submitting] = useSubmitPracticeMutation();
  const [upload, uploading] = useUploadFileMutation();
  const [content, setContent] = useState('');
  const [attachment, setAttachment] = useState<FileInfo>();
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
            void upload({ file, purpose: 'PRACTICE_ATTACHMENT' }).then((response) => { if (response.data) setAttachment(response.data); });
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

// 任务 ID 变化时重新建立表单与幂等键，避免使用上一条任务的实践草稿。
export default function TaskRoute() {
  const { id = '' } = useParams();
  return <TaskDetails key={id} id={id} />;
}
