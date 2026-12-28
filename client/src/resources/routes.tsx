// 校验课程读取权限，并按需加载课程及版本页面。
import { Alert } from 'antd';
import { lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../api';

const CourseList = lazy(() => import('./pages/CourseListPage'));
const CourseVersionList = lazy(() => import('./pages/CourseVersionListPage'));
const CourseVersionPage = lazy(() => import('./pages/CourseVersionDetailPage'));

export default function CourseRoutes() {
  const { data: user } = useGetCurrentUserQuery();
  if (!user?.permissionCodes.includes('resource:read')) return <Alert type="warning" title="没有培训资源查看权限" />;
  const editable = user.globalPermissionCodes.includes('resource:course:manage');
  const publisher = user.globalPermissionCodes.includes('resource:course:publish');
  return <Routes>
    <Route index element={<CourseList editable={editable} />} />
    <Route path=":courseId/versions" element={<CourseVersionList editable={editable} />} />
    <Route path=":courseId/versions/:versionId" element={<CourseVersionPage editable={editable} publisher={publisher} />} />
  </Routes>;
}
