import { Alert, Button, Card, ConfigProvider, Form, Input, Layout, Modal, Space, Spin, Typography } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { useDispatch } from 'react-redux';
import { createBrowserRouter, createRoutesFromElements, Link, Navigate, Outlet, Route, RouterProvider, useNavigate } from 'react-router-dom';
import { eltdApi, useGetCurrentUserQuery, useGetReadinessQuery, useLoginMutation, useLogoutMutation } from './api';
import type { CurrentUser } from './api/session';
import { WorkspaceDraftContext } from './workspace-draft';
const Organization = lazy(() => import('./organization/Organization'));
const CourseCategories = lazy(() => import('./resources/CourseCategories'));
const Courses = lazy(() => import('./resources/Courses'));
const Templates = lazy(() => import('./training/Templates'));
const Plans = lazy(() => import('./training/Plans'));
const MentorAssignments = lazy(() => import('./training/MentorAssignments'));
const Jobs = lazy(() => import('./training/Jobs'));
const MyPlans = lazy(() => import('./learning/Learning').then((module) => ({ default: module.MyPlans })));
const LearnerPlan = lazy(() => import('./learning/Learning').then((module) => ({ default: module.PlanDetails })));
const LearnerTask = lazy(() => import('./learning/Learning').then((module) => ({ default: module.TaskRoute })));
const ReviewQueue = lazy(() => import('./learning/Reviews').then((module) => ({ default: module.ReviewQueue })));
const ReviewDetails = lazy(() => import('./learning/Reviews').then((module) => ({ default: module.ReviewDetails })));
const Workbench = lazy(() => import('./learning/Workbench'));
const TrainingProfile = lazy(() => import('./learning/TrainingProfile'));
const TrainingAnalytics = lazy(() => import('./learning/TrainingAnalytics'));
const ResultExports = lazy(() => import('./training/ResultExports'));
const EmployeeImports = lazy(() => import('./organization/EmployeeImports'));

function canManage(user: CurrentUser) {
  return user.permissionCodes.includes('workspace:admin');
}

function canUsePlans(user: CurrentUser) {
  return user.permissionCodes.some((code) => ['training:plan:create', 'training:plan:approve', 'training:plan:transfer-owner'].includes(code));
}

function canUseWorkbench(user: CurrentUser) {
  return user.permissionCodes.some((code) => ['training:plan:create', 'training:plan:approve', 'practice:review'].includes(code));
}

function canReplaceMentors(user: CurrentUser) {
  return user.permissionCodes.includes('training:plan:reassign-mentor');
}

function Workspace({ title, learning = false, review = false, workbench = false, plans = false, analytics = false, mentors = false, jobs }: {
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
          <Space>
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
            <Typography.Text>{user.displayName}</Typography.Text>
            <Button loading={logoutState.isLoading} onClick={() => {
              if (draftChanged.current) setConfirmLogout(true);
              else void signOut();
            }}>退出登录</Button>
          </Space>
          <Typography.Title level={2}>{title}</Typography.Title>
          {jobs && <Space wrap>
            {canPublish && <Link to="/admin/jobs" aria-current={jobs === 'publish' ? 'page' : undefined}>计划下发</Link>}
            {canImport && <Link to="/admin/jobs/imports" aria-current={jobs === 'import' ? 'page' : undefined}>员工导入</Link>}
            {canExport && <Link to="/admin/jobs/exports" aria-current={jobs === 'export' ? 'page' : undefined}>结果导出</Link>}
          </Space>}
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

function Login() {
  const [login, state] = useLoginMutation();
  const navigate = useNavigate();
  const submit = async (credentials: { username: string; password: string }) => {
    const result = await login(credentials);
    if ('data' in result && result.data) {
      const user = result.data.user;
      navigate(canUseWorkbench(user) ? '/workbench' : canManage(user) ? '/admin' : user.permissionCodes.includes('analytics:read') ? '/admin/analytics' : user.employeeId ? '/learning' :
        canUsePlans(user) ? '/admin/plans' : user.permissionCodes.includes('employee:manage') ? '/admin/jobs/imports' :
          canReplaceMentors(user) ? '/admin/mentor-assignments' : '/learning', { replace: true });
    }
  };
  const message = state.error && 'message' in state.error ? state.error.message : '登录失败';

  return (
    <Layout style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <Card title="登录 ELTD" style={{ width: 'min(100%, 400px)' }}>
        <Form layout="vertical" onFinish={submit}>
          <Form.Item label="用户名" name="username" rules={[{ required: true }]}>
            <Input autoComplete="username" maxLength={64} />
          </Form.Item>
          <Form.Item label="密码" name="password" rules={[{ required: true }]}>
            <Input.Password autoComplete="current-password" maxLength={128} />
          </Form.Item>
          {state.isError && <Alert type="error" showIcon title={message} style={{ marginBottom: 16 }} />}
          <Button type="primary" htmlType="submit" loading={state.isLoading} block>登录</Button>
        </Form>
      </Card>
    </Layout>
  );
}

function ServiceStatus() {
  const { data, isFetching, isError, refetch } = useGetReadinessQuery();
  return (
    <Space orientation="vertical">
      {isFetching && <Spin />}
      {isError && <Alert type="error" showIcon title="ELTD 服务未就绪" />}
      {!isError && data?.status === 'UP' && <Alert type="success" showIcon title="ELTD 服务已就绪" />}
      {!isError && data && data.status !== 'UP' && <Alert type="warning" showIcon title="ELTD 服务降级" />}
      <Button onClick={refetch} loading={isFetching}>重新检查</Button>
    </Space>
  );
}

const router = createBrowserRouter(createRoutesFromElements(
  <>
    <Route path="/login" element={<Login />} />
    <Route path="/admin" element={<Workspace title="培训管理端" />}>
      <Route index element={<ServiceStatus />} />
      <Route path="organization" element={<Suspense fallback={<Spin />}><Organization /></Suspense>} />
      <Route path="organization/employees/:employeeId/training-profile" element={<Suspense fallback={<Spin />}><TrainingProfile /></Suspense>} />
      <Route path="resources/categories" element={<Suspense fallback={<Spin />}><CourseCategories /></Suspense>} />
      <Route path="resources/courses/*" element={<Suspense fallback={<Spin />}><Courses /></Suspense>} />
      <Route path="templates/*" element={<Suspense fallback={<Spin />}><Templates /></Suspense>} />
    </Route>
    <Route path="/admin/mentor-assignments" element={<Workspace title="导师替换" mentors />}>
      <Route index element={<Suspense fallback={<Spin />}><MentorAssignments /></Suspense>} />
    </Route>
    <Route path="/admin/plans" element={<Workspace title="培训管理端" plans />}>
      <Route path="*" element={<Suspense fallback={<Spin />}><Plans /></Suspense>} />
    </Route>
    <Route path="/admin/analytics" element={<Workspace title="培训统计" analytics />}>
      <Route index element={<Suspense fallback={<Spin />}><TrainingAnalytics /></Suspense>} />
    </Route>
    <Route path="/admin/jobs" element={<Workspace title="作业任务中心" jobs="publish" />}>
      <Route index element={<Suspense fallback={<Spin />}><Jobs /></Suspense>} />
      <Route path=":id" element={<Suspense fallback={<Spin />}><Jobs /></Suspense>} />
    </Route>
    <Route path="/admin/jobs/imports" element={<Workspace title="作业任务中心" jobs="import" />}>
      <Route index element={<Suspense fallback={<Spin />}><EmployeeImports /></Suspense>} />
      <Route path=":id" element={<Suspense fallback={<Spin />}><EmployeeImports /></Suspense>} />
    </Route>
    <Route path="/admin/jobs/exports" element={<Workspace title="作业任务中心" jobs="export" />}>
      <Route index element={<Suspense fallback={<Spin />}><ResultExports /></Suspense>} />
      <Route path=":id" element={<Suspense fallback={<Spin />}><ResultExports /></Suspense>} />
    </Route>
    <Route path="/workbench" element={<Workspace title="待办工作台" workbench />}>
      <Route index element={<Suspense fallback={<Spin />}><Workbench /></Suspense>} />
      <Route path=":section" element={<Suspense fallback={<Spin />}><Workbench /></Suspense>} />
    </Route>
    <Route path="/admin/reviews" element={<Workspace title="导师审核" review />}>
      <Route index element={<Suspense fallback={<Spin />}><ReviewQueue /></Suspense>} />
      <Route path=":id" element={<Suspense fallback={<Spin />}><ReviewDetails /></Suspense>} />
    </Route>
    <Route path="/learning" element={<Workspace title="员工学习端" learning />}>
      <Route index element={<Suspense fallback={<Spin />}><MyPlans /></Suspense>} />
      <Route path="profile" element={<Suspense fallback={<Spin />}><TrainingProfile /></Suspense>} />
      <Route path="plans/:id" element={<Suspense fallback={<Spin />}><LearnerPlan /></Suspense>} />
      <Route path="tasks/:id" element={<Suspense fallback={<Spin />}><LearnerTask /></Suspense>} />
    </Route>
    <Route path="*" element={<Navigate replace to="/admin" />} />
  </>,
));

export function EltdApp() {
  return <ConfigProvider locale={zhCN}><RouterProvider router={router} /></ConfigProvider>;
}
