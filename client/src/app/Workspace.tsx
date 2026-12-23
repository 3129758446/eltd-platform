import { Alert, Button, Flex, Layout, Modal, Space, Spin, Typography } from 'antd';
import { useMemo, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { Link, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { eltdApi, useGetCurrentUserQuery, useLogoutMutation } from '../api';
import { WorkspaceDraftContext } from '../workspace-draft';
import { canManage, canReplaceMentors, canUsePlans, canUseWorkbench } from './access';

export function Workspace({ title, learning = false, review = false, workbench = false, plans = false, analytics = false, mentors = false, jobs }: {
  title: string; learning?: boolean; review?: boolean; workbench?: boolean; plans?: boolean; analytics?: boolean; mentors?: boolean;
  jobs?: 'publish' | 'import' | 'export';
}) {
  const { data: user, error, isFetching, refetch } = useGetCurrentUserQuery(undefined, { refetchOnMountOrArgChange: true });
  const [logout, logoutState] = useLogoutMutation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const draftChanged = useRef(false);
  const draftState = useMemo(() => ({
    isDirty: () => draftChanged.current,
    setDirty: (value: boolean) => { draftChanged.current = value; },
  }), []);
  const [confirmLogout, setConfirmLogout] = useState(false);

  if (isFetching && !user) return <Spin />;
  if (error && 'status' in error && error.status === 401) return <Navigate to="/login" replace />;
  if (error || !user) {
    return <Alert type="error" showIcon title="无法读取登录状态" action={<Button onClick={refetch}>重试</Button>} />;
  }
  const canExport = user.permissionCodes.includes('analytics:read') && user.permissionCodes.includes('analytics:export');
  const canImport = user.permissionCodes.includes('employee:manage');
  const canPublish = user.permissionCodes.includes('training:plan:create');
  // 每类工作台使用自己的业务权限，部门角色也能进入授权页面。
  const allowed = review ? user.permissionCodes.includes('practice:review') : learning ? Boolean(user.employeeId) :
    workbench ? canUseWorkbench(user) : plans ? canUsePlans(user) :
      jobs ? { publish: canPublish, import: canImport, export: canExport }[jobs] :
      analytics ? user.permissionCodes.includes('analytics:read') : mentors ? canReplaceMentors(user) : canManage(user);

  const signOut = async () => {
    const result = await logout();
    setConfirmLogout(false);
    if ('error' in result) return;
    draftChanged.current = false;
    navigate('/login', { replace: true });
    dispatch(eltdApi.util.resetApiState());
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Content style={{ padding: 24 }}>
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <Flex component="header" wrap="wrap" justify="space-between" align="start" gap="small">
            <nav aria-label="业务导航">
              <Space wrap>
                {canManage(user) && <Link to="/admin">管理端</Link>}
                {canUseWorkbench(user) && <Link to="/workbench">待办工作台</Link>}
                {user.permissionCodes.includes('analytics:read') && <Link to="/admin/analytics">培训统计</Link>}
                {canManage(user) && (user.permissionCodes.some((code) => ['org:read', 'employee:read'].includes(code))
                  || user.globalPermissionCodes.some((code) => ['system:users', 'system:roles', 'system:audit:read'].includes(code)))
                  && <Link to="/admin/organization">组织人员</Link>}
                {canManage(user) && user.permissionCodes.includes('resource:read')
                  && <Link to="/admin/resources/categories">课程分类</Link>}
                {canManage(user) && user.permissionCodes.includes('resource:read')
                  && <Link to="/admin/resources/courses">课程管理</Link>}
                {canManage(user) && user.globalPermissionCodes.includes('training:template:read')
                  && <Link to="/admin/templates">培养模板</Link>}
                {canUsePlans(user) && <Link to="/admin/plans">培训计划</Link>}
                {(canPublish || canImport || canExport) &&
                  <Link to={canPublish ? '/admin/jobs' : canImport ? '/admin/jobs/imports' : '/admin/jobs/exports'}>作业任务中心</Link>}
                {canReplaceMentors(user) && <Link to="/admin/mentor-assignments">导师替换</Link>}
                {user.employeeId && <Link to="/learning">员工端</Link>}
                {user.employeeId && <Link to="/learning/profile">我的培训档案</Link>}
                {user.permissionCodes.includes('practice:review') && <Link to="/admin/reviews">导师审核</Link>}
              </Space>
            </nav>
            <Space>
              <Typography.Text>{user.displayName}</Typography.Text>
              <Button loading={logoutState.isLoading} onClick={() => {
                if (draftChanged.current) setConfirmLogout(true);
                else void signOut();
              }}>退出登录</Button>
            </Space>
          </Flex>
          <Typography.Title level={2}>{title}</Typography.Title>
          {jobs && <nav aria-label="作业类型">
            <Space wrap>
              {canPublish && <Link to="/admin/jobs" aria-current={jobs === 'publish' ? 'page' : undefined}>计划下发</Link>}
              {canImport && <Link to="/admin/jobs/imports" aria-current={jobs === 'import' ? 'page' : undefined}>员工导入</Link>}
              {canExport && <Link to="/admin/jobs/exports" aria-current={jobs === 'export' ? 'page' : undefined}>结果导出</Link>}
            </Space>
          </nav>}
          {logoutState.isError && <Alert type="error" showIcon title="退出失败，请重试" />}
          {allowed ? <WorkspaceDraftContext.Provider value={draftState}><Outlet /></WorkspaceDraftContext.Provider>
            : <Alert type="warning" showIcon title="没有此工作台的访问权限" />}
          <Modal open={confirmLogout} title="退出前有未保存的草稿" okText="放弃修改并退出" cancelText="继续编辑"
            okButtonProps={{ danger: true }} onOk={signOut} confirmLoading={logoutState.isLoading}
            onCancel={() => { if (!logoutState.isLoading) setConfirmLogout(false); }}>
            <Typography.Text>退出后，当前表单中未保存的内容将丢失。</Typography.Text>
          </Modal>
        </Space>
      </Layout.Content>
    </Layout>
  );
}
