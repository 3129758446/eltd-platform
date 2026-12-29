// 读取课程附件，处理下载、上传及移除确认。
import { Button, Space, Popconfirm, Typography, Upload } from 'antd';
import { useFileMetadataQuery, useUploadFileMutation } from '@/api/files';
import { FileDownloadButton } from '@/components/FileDownloadButton';
import { QueryError } from '@/components/QueryError';

function AttachmentRow({ id, remove }: { id: string; remove?: () => void }) {
  const { currentData, error, isFetching } = useFileMetadataQuery(id, { refetchOnMountOrArgChange: true });
  // 重新校验权限时隐藏缓存中的附件名称与下载入口。
  const data = error || isFetching ? undefined : currentData;
  return <Space wrap>
    <Typography.Text>{data?.originalName ?? (error ? '附件不可用' : '读取附件…')}</Typography.Text>
    {data && <FileDownloadButton file={data} label="下载" />}
    {remove && <Popconfirm title="移除附件？" description="保存草稿后，此附件将从该课程版本移除。"
      okText="确认移除" okButtonProps={{ danger: true }} onConfirm={remove}>
      <Button type="link" danger>移除附件</Button>
    </Popconfirm>}
  </Space>;
}

export function CourseAttachments({ identifiers, onChange, onUploading, disabled }: {
  identifiers: string[]; onChange?: (value: string[]) => void; onUploading?: (value: boolean) => void; disabled?: boolean;
}) {
  const [upload, uploading] = useUploadFileMutation();
  const canEdit = !disabled && !uploading.isLoading && Boolean(onChange);
  if (!identifiers.length && !onChange) return null;
  return <Space orientation="vertical">
    <Typography.Text strong>课程附件</Typography.Text>
    {identifiers.map((id) => <AttachmentRow key={id} id={id}
      remove={canEdit ? () => onChange?.(identifiers.filter((item) => item !== id)) : undefined} />)}
    {onChange && <Upload accept=".pdf,.png,.jpg,.jpeg" showUploadList={false} disabled={!canEdit || identifiers.length >= 20}
      beforeUpload={(file) => {
        // 等待上传返回文件 ID 再更新草稿，上传期间阻止提交尚未完整的附件清单。
        onUploading?.(true);
        void upload({ file, purpose: 'COURSE_RESOURCE' }).then((result) => {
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
