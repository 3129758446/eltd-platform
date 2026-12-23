import { Button, Popconfirm, Space, Typography, Upload } from 'antd';
import { useCourseAttachmentQuery, useDownloadCourseAttachmentMutation, useUploadCourseAttachmentMutation } from '../api/resources';
import { QueryError } from '../organization/fields';

function AttachmentRow({ id, remove }: { id: string; remove?: () => void }) {
  const { data, error } = useCourseAttachmentQuery(id, { refetchOnMountOrArgChange: true });
  const [download, downloading] = useDownloadCourseAttachmentMutation();
  return <Space wrap>
    <Typography.Text>{data?.originalName ?? (error ? '附件不可用' : '读取附件…')}</Typography.Text>
    <Button type="link" disabled={!data || Boolean(error)} loading={downloading.isLoading}
      onClick={() => { if (data) void download({ id, filename: data.originalName }); }}>下载</Button>
    {remove && <Popconfirm title="移除附件？" description="保存草稿后，此附件将从该课程版本移除。"
      okText="确认移除" okButtonProps={{ danger: true }} onConfirm={remove}>
      <Button type="link" danger>移除附件</Button>
    </Popconfirm>}
    <QueryError error={downloading.error} />
  </Space>;
}

export function CourseAttachments({ identifiers, onChange, onUploading, disabled }: {
  identifiers: string[]; onChange?: (value: string[]) => void; onUploading?: (value: boolean) => void; disabled?: boolean;
}) {
  const [upload, uploading] = useUploadCourseAttachmentMutation();
  const canEdit = !disabled && !uploading.isLoading && Boolean(onChange);
  if (!identifiers.length && !onChange) return null;
  return <Space orientation="vertical">
    <Typography.Text strong>课程附件</Typography.Text>
    {identifiers.map((id) => <AttachmentRow key={id} id={id}
      remove={canEdit ? () => onChange?.(identifiers.filter((item) => item !== id)) : undefined} />)}
    {onChange && <Upload accept=".pdf,.png,.jpg,.jpeg" showUploadList={false} disabled={!canEdit || identifiers.length >= 20}
      beforeUpload={(file) => {
        onUploading?.(true);
        void upload(file).then((result) => {
          if (result.data) onChange([...identifiers, result.data.id]);
        }).finally(() => onUploading?.(false));
        return Upload.LIST_IGNORE;
      }}>
      <Button loading={uploading.isLoading} disabled={!canEdit || identifiers.length >= 20}>上传附件</Button>
    </Upload>}
    {onChange && <Typography.Text type="secondary">支持 PDF、PNG、JPEG，单个文件最多 5 MiB，草稿可绑定 20 个附件。</Typography.Text>}
    <QueryError error={uploading.error} />
  </Space>;
}
