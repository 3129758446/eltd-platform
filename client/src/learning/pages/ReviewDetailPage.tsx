// 展示实践证据，并按审核窗口开放验收或退回操作。
import { Button, Card, Descriptions, Input, Modal, Space, Spin, Tag, Typography } from 'antd';
import { useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useDecidePracticeMutation, usePracticeSubmissionQuery } from '@/api/learning';
import { BackButton } from '@/app/BackButton';
import { FileDownloadButton } from '@/components/FileDownloadButton';
import { QueryError } from '@/components/QueryError';
import { timeLabel } from '@/utils/date-time';
import { statusLabel, useBoundary } from '../model/learning-state';
import { root } from '../model/review-queue';

// 以提交 ID 隔离详情内的表单状态和查询。
export default function ReviewDetails() {
  const { id = '' } = useParams();
  // 切换提交时重建审核表单，避免沿用上一条提交的操作和理由。
  return <SubmissionDetails key={id} id={id} />;
}

// 以服务端返回的允许命令决定是否显示确认弹窗，截止刷新会收起操作。
function SubmissionDetails({ id }: { id: string }) {
  const [params] = useSearchParams();
  const result = usePracticeSubmissionQuery(id, { refetchOnMountOrArgChange: true });
  const [decide, decision] = useDecidePracticeMutation();
  const deciding = useRef(false);
  const [action, setAction] = useState<'APPROVE' | 'RETURN'>();
  const [reason, setReason] = useState('');
  const data = result.error ? undefined : result.currentData;
  useBoundary(data, result.refetch);
  const back = <BackButton to={{ pathname: root, search: params.toString() }} label="返回导师审核" />;
  if (result.error) return <Space orientation="vertical">{back}<QueryError error={result.error} /></Space>;
  if (!data || result.isFetching) return <Spin />;
  const reviewable = data.allowedCommands.includes('REVIEW');
  const close = () => { setAction(undefined); setReason(''); decision.reset(); };
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {back}
    <Typography.Title level={3}>{data.context.taskTitle} <Tag>{statusLabel[data.displayStatus]}</Tag></Typography.Title>
    <Descriptions items={[
      { key: 'employee', label: '员工', children: data.context.employeeName },
      { key: 'instructions', label: '实践说明', children: data.context.instructions },
      { key: 'criteria', label: '验收标准', children: data.context.acceptanceCriteria },
      { key: 'submitted', label: '提交时间', children: timeLabel(data.submittedAt) },
    ]} />
    <Card title={'第 ' + data.attemptNo + ' 次提交'}>
      <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{data.content}</Typography.Paragraph>
      {data.attachment && <FileDownloadButton file={data.attachment} />}
      {data.review && <Typography.Text>{data.review.decision === 'APPROVE' ? '已通过' : '已退回'} {data.review.reason}</Typography.Text>}
    </Card>
    {reviewable && <Space>
      <Button type="primary" onClick={() => setAction('APPROVE')}>通过</Button>
      <Button danger onClick={() => setAction('RETURN')}>退回</Button>
    </Space>}
    <Modal title={action === 'RETURN' ? '退回实践成果' : '通过实践验收'} open={reviewable && Boolean(action)} confirmLoading={decision.isLoading}
      okButtonProps={{ disabled: !reviewable || (action === 'RETURN' && !reason.trim()) }}
      onCancel={() => { if (!deciding.current) close(); }}
      onOk={async () => {
        // 提交状态更新前的重复确认也只能发出一条命令。
        if (!action || !reviewable || deciding.current || (action === 'RETURN' && !reason.trim())) return;
        deciding.current = true;
        try {
          const response = await decide({ id, revision: data.taskRevision, decision: action, ...(action === 'RETURN' ? { reason } : {}) });
          if (response.data) close();
          else void result.refetch();
        } finally {
          deciding.current = false;
        }
      }}>
      <QueryError error={decision.error} />
      {action === 'RETURN' && <Input.TextArea aria-label="退回原因" maxLength={500} value={reason}
        onChange={(event) => setReason(event.target.value)} />}
    </Modal>
  </Space>;
}
