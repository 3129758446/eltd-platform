// 展示只读版本正文及附件，并提供获授权的发布、下架操作。
import { Alert, Button, Form, Input, Space, Popconfirm, Typography } from 'antd';
import { useState } from 'react';
import { useChangeCoursePublicationMutation } from '../../api/resources';
import type { CourseVersion } from '../../api/resources';
import { timeLabel } from '../../utils/date-time';
import { FormEditor } from '../../components/FormEditor';
import { QueryError } from '../../components/QueryError';
import { CourseAttachments } from './CourseAttachments';
import { Markdown } from './CourseMarkdown';

export function PublishedVersion({ version, publisher, eligible, reload }: {
  version: CourseVersion; publisher: boolean; eligible: boolean; reload: () => Promise<CourseVersion>;
}) {
  const [change, changing] = useChangeCoursePublicationMutation();
  // 只发布的账号在草稿发布后仍使用此组件，须按本次动作区分发布和下架结果。
  const published = changing.isSuccess && changing.originalArgs?.action === 'publish';
  const unpublished = changing.isSuccess && changing.originalArgs?.action === 'unpublish';
  const [editing, setEditing] = useState<number>();
  const [reloadError, setReloadError] = useState<unknown>();
  const refresh = async () => {
    try {
      await reload();
      setReloadError(undefined);
    } catch (error) {
      setReloadError(error);
    }
  };
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {publisher && version.status === 'DRAFT' && <Popconfirm title="发布此版本？"
      description="发布后正文和附件将只读。" onConfirm={async () => {
        const result = await change({ action: 'publish', id: version.id, courseId: version.courseId, revision: version.revision });
        if (!result.error) await refresh();
      }}>
      <Button type="primary" loading={changing.isLoading} disabled={!eligible || !version.content.trim() || published}>发布版本</Button>
    </Popconfirm>}
    {version.status === 'DRAFT' && <QueryError error={changing.error} />}
    {version.publishedAt && <Typography.Text>发布时间 {timeLabel(version.publishedAt)}</Typography.Text>}
    {version.unpublishedAt && <Typography.Text>下架时间 {timeLabel(version.unpublishedAt)}</Typography.Text>}
    {publisher && version.status === 'PUBLISHED' && <Space wrap>
      <Button danger disabled={unpublished} onClick={() => setEditing(version.revision)}>下架版本</Button>
      {changing.error && <Button onClick={() => void refresh()}>刷新版本</Button>}
    </Space>}
    {published && <Alert type="success" title="版本已发布" />}
    {unpublished && <Alert type="success" title="版本已下架" />}
    <QueryError error={reloadError} />
    {publisher && editing !== undefined && version.status === 'PUBLISHED' &&
      <FormEditor<{ reason: string }> title="下架版本" initial={{}} close={() => setEditing(undefined)}
        action={{ text: '确认下架', danger: true }}
        save={({ reason }) => change({
          action: 'unpublish', id: version.id, courseId: version.courseId, revision: editing, reason,
        }).unwrap()}>
        <Alert type="info" title="下架后此版本将停止用于新的培训引用，并保留历史正文。" />
        <Form.Item name="reason" label="下架理由" rules={[{ required: true, whitespace: true }]}>
          <Input.TextArea maxLength={500} rows={3} />
        </Form.Item>
      </FormEditor>}
    <Typography.Paragraph>{version.summary}</Typography.Paragraph>
    <Typography.Text>预计 {version.estimatedMinutes} 分钟</Typography.Text>
    <CourseAttachments identifiers={version.fileIds} />
    <Markdown content={version.content} />
  </Space>;
}
