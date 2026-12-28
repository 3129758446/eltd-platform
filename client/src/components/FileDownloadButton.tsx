// 使用统一文件下载接口展示下载按钮、进行中状态与错误提示。
import { Button } from 'antd';
import { useDownloadCourseAttachmentMutation } from '../api/resources';
import { QueryError } from './QueryError';

export function FileDownloadButton({ file, disabled, label }: {
  file?: { id: string; originalName: string };
  disabled?: boolean;
  label?: string;
}) {
  const [download, state] = useDownloadCourseAttachmentMutation();
  // 文件可见性由服务端重新鉴权，按钮只在拿到有效文件信息后发起请求。
  return <>
    <Button type="link" disabled={disabled || !file} loading={state.isLoading}
      onClick={() => { if (file && !disabled) void download({ id: file.id, filename: file.originalName }); }}>
      {label ?? (file ? '下载 ' + file.originalName : '下载')}
    </Button>
    <QueryError error={state.error} />
  </>;
}
