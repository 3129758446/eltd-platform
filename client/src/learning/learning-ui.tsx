import { Button } from 'antd';
import { useDownloadCourseAttachmentMutation } from '../api/resources';
import { QueryError } from '../organization/fields';

export function EvidenceDownload({ file }: { file: { id: string; originalName: string } }) {
  const [download, state] = useDownloadCourseAttachmentMutation();
  return <>
    <Button type="link" loading={state.isLoading} onClick={() => { void download({ id: file.id, filename: file.originalName }); }}>
      下载 {file.originalName}
    </Button>
    <QueryError error={state.error} />
  </>;
}
