// 使用统一文件下载接口展示下载按钮、进行中状态与错误提示。
import { Button } from 'antd';
import { useDownloadFileMutation } from '@/api/files';
import type { FileInfo } from '@/api/files';
import { QueryError } from './QueryError';

export function FileDownloadButton({ file, label }: { file: FileInfo; label?: string }) {
  const [download, state] = useDownloadFileMutation();
  // 文件可见性由服务端重新鉴权，按钮只在拿到有效文件信息后发起请求。
  return <>
    <Button type="link" loading={state.isLoading}
      onClick={() => { void download({ id: file.id, filename: file.originalName }); }}>
      {label ?? '下载 ' + file.originalName}
    </Button>
    <QueryError error={state.error} />
  </>;
}
