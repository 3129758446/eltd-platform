// 展示实践提交、附件和导师审核历史。
import { Card, List, Space, Typography } from 'antd';
import type { Submission } from '../../api/learning';
import { FileDownloadButton } from '../../components/FileDownloadButton';
import { timeLabel } from '../../utils/date-time';

export function History({ records }: { records: Submission[] }) {
  return <Card title="实践提交记录">
    <List dataSource={records} renderItem={(record) => <List.Item>
      <Space orientation="vertical">
        <Typography.Text strong>第 {record.attemptNo} 次提交 · {timeLabel(record.submittedAt)}</Typography.Text>
        <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{record.content}</Typography.Paragraph>
        {record.attachment && <FileDownloadButton file={record.attachment} />}
        {record.review && <Typography.Text>{record.review.decision === 'APPROVE' ? '已通过' : '已退回'} {record.review.reason}</Typography.Text>}
      </Space>
    </List.Item>} />
  </Card>;
}
