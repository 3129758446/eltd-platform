// 分页展示单项实践的提交、附件和审核记录。
import { List, Modal, Pagination, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useTrainingProfileSubmissionsQuery } from '../../api/profile';
import { FileDownloadButton } from '../../components/FileDownloadButton';
import { QueryError } from '../../components/QueryError';
import { timeLabel } from '../../utils/date-time';
import { refreshOnOpen } from '../model/profile-display';

export function Submissions({ employeeId, planId, task, close }: { employeeId?: string; planId: string;
  task: { id: string; title: string }; close: () => void }) {
  const [page, setPage] = useState(1);
  const query = useTrainingProfileSubmissionsQuery({ employeeId, planId, taskId: task.id, page }, refreshOnOpen);
  const data = query.error || query.isFetching ? undefined : query.currentData;
  return <Modal title={task.title + ' · 提交与审核'} open footer={null} onCancel={close}>
    <QueryError error={query.error} />
    <List dataSource={data?.items} loading={query.isFetching} renderItem={(item) => <List.Item>
      <Space orientation="vertical">
        <Typography.Text strong>第 {item.attemptNo} 次提交 · {timeLabel(item.submittedAt)}</Typography.Text>
        <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{item.content}</Typography.Paragraph>
        {item.attachment && <FileDownloadButton file={item.attachment} />}
        {item.review && <Space wrap>
          <Tag>{item.review.decision === 'APPROVE' ? '已通过' : '已退回'}</Tag>
          <Typography.Text>审核人 {item.review.reviewerName}</Typography.Text>
          <Typography.Text>{timeLabel(item.review.reviewedAt)} {item.review.reason}</Typography.Text>
        </Space>}
      </Space>
    </List.Item>} />
    <Pagination current={page} total={data?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Modal>;
}
