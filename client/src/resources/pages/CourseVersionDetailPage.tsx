// 按课程和版本读取详情，区分课程归属及草稿读写权限。
import { Alert, Space, Spin, Typography } from 'antd';
import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useCategoryOptionsQuery, useCourseQuery, useLazyCourseVersionQuery } from '../../api/resources';
import { BackButton } from '../../app/BackButton';
import { QueryError } from '../../components/QueryError';
import { DraftEditor } from '../components/CourseVersionDraft';
import { PublishedVersion } from '../components/CourseVersionReadOnly';
import { versionPath, statusLabels } from '../model/course-version-display';

export default function CourseVersionPage({ editable, publisher }: { editable: boolean; publisher: boolean }) {
  const { courseId = '', versionId = '' } = useParams();
  return <CourseVersionDetail key={versionId} courseId={courseId} versionId={versionId} editable={editable} publisher={publisher} />;
}

function CourseVersionDetail({ courseId, versionId, editable, publisher }: {
  courseId: string; versionId: string; editable: boolean; publisher: boolean;
}) {
  const [load, { currentData, error }] = useLazyCourseVersionQuery();
  const [authorized, setAuthorized] = useState(false);
  useEffect(() => {
    let active = true;
    void load(versionId).then((result) => {
      if (active && result.isSuccess) setAuthorized(true);
    });
    return () => { active = false; };
  }, [load, versionId]);

  // 直接访问版本链接时，先用当前会话读取一次，避免复用其他权限下的缓存。
  const version = authorized ? currentData : undefined;
  const checkEligibility = publisher && version?.status === 'DRAFT';
  const course = useCourseQuery(courseId, { skip: !checkEligibility });
  const categories = useCategoryOptionsQuery(undefined, { skip: !checkEligibility });
  const eligible = !course.error && !categories.error && course.currentData?.status === 'ACTIVE' &&
    categories.currentData?.some(({ id, status }) => id === course.currentData?.categoryId && status === 'ACTIVE');
  const unavailable = error && 'status' in error && [401, 403, 404].includes(Number(error.status));
  const cannotReadDraft = version?.status === 'DRAFT' && !editable && !publisher;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <BackButton to={versionPath(courseId)} label="返回版本列表" />
    {!authorized && !error && <Spin />}
    {error && <QueryError error={error} />}
    {!unavailable && cannotReadDraft && <Alert type="warning" title="没有查看此草稿的权限" />}
    {!unavailable && !cannotReadDraft && version && (version.courseId !== courseId ? <Alert type="warning" title="该版本不属于此课程" /> : <>
      <Typography.Title level={3}>{version.title} · v{version.versionNo}</Typography.Title>
      <Typography.Text>{statusLabels[version.status]}</Typography.Text>
      {editable && version.status === 'DRAFT'
        ? <DraftEditor key={version.id} version={version} reload={() => load(versionId).unwrap()} publisher={publisher} eligible={Boolean(eligible)} />
        : <PublishedVersion key={version.id} version={version} publisher={publisher} eligible={Boolean(eligible)}
          reload={() => load(versionId).unwrap()} />}
    </>)}
  </Space>;
}
