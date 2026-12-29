// 按课程列出版本，提供新建或复制草稿入口。
import { Alert, Button, Space, Table, Typography } from 'antd';
import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useActivePageNavigation } from '@/hooks/useActivePageNavigation';
import {
  useCategoryOptionsQuery,
  useCourseQuery,
  useCourseVersionsQuery,
  useCreateCourseVersionMutation,
} from '@/api/resources';
import type { VersionSummary } from '@/api/resources';
import { BackButton } from '@/app/BackButton';
import { QueryError } from '@/components/QueryError';
import { coursesPath, versionPath, statusLabels } from '../model/course-version-display';

export default function CourseVersionList({ editable }: { editable: boolean }) {
  const { courseId = '' } = useParams();
  return <CourseVersions key={courseId} courseId={courseId} editable={editable} />;
}

function CourseVersions({ courseId, editable }: { courseId: string; editable: boolean }) {
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20 });
  const course = useCourseQuery(courseId);
  const versions = useCourseVersionsQuery({ courseId, ...pagination });
  const categories = useCategoryOptionsQuery(undefined, { skip: !editable });
  const [create, creating] = useCreateCourseVersionMutation();
  const draftPending = useRef(false);
  const navigate = useActivePageNavigation();
  const courseData = course.error ? undefined : course.currentData;
  const versionPage = versions.error ? undefined : versions.currentData;
  const category = categories.error ? undefined : categories.currentData?.find(({ id }) => id === courseData?.categoryId);
  const canCreate = editable && courseData?.status === 'ACTIVE' && category?.status === 'ACTIVE';
  const newDraft = async (sourceVersionId?: string) => {
    if (!canCreate || draftPending.current) return;
    draftPending.current = true;
    try {
      const result = await create({ courseId, sourceVersionId });
      // 草稿可以继续创建，旧页面的回执不能改变用户已选择的目的地。
      if (result.data) void navigate(`${versionPath(courseId)}/${result.data.id}`);
    } finally {
      draftPending.current = false;
    }
  };

  return <Space orientation="vertical" style={{ width: '100%' }}>
    <BackButton to={coursesPath} label="返回课程列表" />
    <Typography.Title level={3}>{courseData?.title ?? '课程版本'}</Typography.Title>
    <QueryError error={course.error ?? versions.error ?? categories.error ?? creating.error} />
    {editable && courseData && <Button type="primary" disabled={!canCreate} loading={creating.isLoading}
      onClick={() => void newDraft()}>新建草稿</Button>}
    {editable && courseData && category && !canCreate &&
      <Alert type="info" title="新建草稿需要在用课程及在用分类" />}
    <Table<VersionSummary> rowKey="id" dataSource={versionPage?.items} loading={versions.isFetching}
      pagination={{
        current: pagination.page, pageSize: pagination.pageSize, total: versionPage?.total,
        onChange: (page, pageSize) => setPagination({ page, pageSize }),
      }}
      columns={[
        { title: '版本号', dataIndex: 'versionNo', render: (number: number) => `v${number}` },
        { title: '版本标题', dataIndex: 'title' },
        { title: '状态', dataIndex: 'status', render: (status: VersionSummary['status']) => statusLabels[status] },
        { title: '操作', render: (_, row) => <Space>
          <Link to={`${versionPath(courseId)}/${row.id}`}>{editable && row.status === 'DRAFT' ? '编辑草稿' : '查看版本'}</Link>
          {canCreate && <Button type="link" disabled={creating.isLoading} onClick={() => void newDraft(row.id)}>复制为草稿</Button>}
        </Space> },
      ]} />
  </Space>;
}
