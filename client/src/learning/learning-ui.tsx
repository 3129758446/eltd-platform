import { ArrowLeftOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useDownloadCourseAttachmentMutation } from '../api/resources';
import { QueryError } from '../organization/fields';

export function LearningBackButton({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate();
  return <Button icon={<ArrowLeftOutlined />} onClick={() => { void navigate(to); }}>{label}</Button>;
}

export function EvidenceDownload({ file }: { file: { id: string; originalName: string } }) {
  const [download, state] = useDownloadCourseAttachmentMutation();
  return <>
    <Button type="link" loading={state.isLoading} onClick={() => { void download({ id: file.id, filename: file.originalName }); }}>
      下载 {file.originalName}
    </Button>
    <QueryError error={state.error} />
  </>;
}
