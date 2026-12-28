// 安全展示课程正文的 Markdown 预览。
import ReactMarkdown from 'react-markdown';
import { Card, Typography } from 'antd';

export function Markdown({ content }: { content: string }) {
  return <Card title="正文预览">
    {content ? <ReactMarkdown skipHtml>{content}</ReactMarkdown> : <Typography.Text type="secondary">暂无正文</Typography.Text>}
  </Card>;
}
