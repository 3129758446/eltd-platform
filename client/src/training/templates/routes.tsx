// 按模板权限加载列表、版本历史和版本详情。
import { Alert } from 'antd';
import { lazy } from 'react';
import { Route, Routes } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../../api';

const TemplateList = lazy(() => import('./pages/TemplateListPage'));
const History = lazy(() => import('./pages/TemplateHistoryPage'));
const Version = lazy(() => import('./pages/TemplateVersionPage'));

// 查看模板只需要读取权限。编辑与发布还需要资源读取和各自的全组织权限。
export default function TemplateRoutes() {
  const { data: user } = useGetCurrentUserQuery();
  if (!user?.permissionCodes.includes('training:template:read')) return <Alert type="warning" title="没有查看模板的权限" />;
  const readResources = user.permissionCodes.includes('resource:read');
  const edit = readResources && user.globalPermissionCodes.includes('training:template:manage');
  const publish = readResources && user.globalPermissionCodes.includes('training:template:publish');
  return <Routes>
    <Route index element={<TemplateList edit={edit} />} />
    <Route path=":id" element={<History />} />
    <Route path="version/:id" element={<Version ownerId={user.id} edit={edit} publish={publish} />} />
  </Routes>;
}
