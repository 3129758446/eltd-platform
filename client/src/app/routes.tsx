import { Alert, Button, Space, Spin } from 'antd';
import { lazy, Suspense } from 'react';
import { createBrowserRouter, createRoutesFromElements, Navigate, Outlet, Route, RouterProvider } from 'react-router-dom';
import { useGetReadinessQuery } from '../api';
import { Login } from './Login';
import { Workspace } from './Workspace';

const Organization = lazy(() => import('../organization/Organization'));
const CourseCategories = lazy(() => import('../resources/CourseCategories'));
const Courses = lazy(() => import('../resources/Courses'));
const Templates = lazy(() => import('../training/Templates'));
const Plans = lazy(() => import('../training/Plans'));
const MentorAssignments = lazy(() => import('../training/MentorAssignments'));
const Jobs = lazy(() => import('../training/Jobs'));
const MyPlans = lazy(() => import('../learning/Learning').then((module) => ({ default: module.MyPlans })));
const LearnerPlan = lazy(() => import('../learning/Learning').then((module) => ({ default: module.PlanDetails })));
const LearnerTask = lazy(() => import('../learning/Learning').then((module) => ({ default: module.TaskRoute })));
const ReviewQueue = lazy(() => import('../learning/Reviews').then((module) => ({ default: module.ReviewQueue })));
const ReviewDetails = lazy(() => import('../learning/Reviews').then((module) => ({ default: module.ReviewDetails })));
const Workbench = lazy(() => import('../learning/Workbench'));
const TrainingProfile = lazy(() => import('../learning/TrainingProfile'));
const TrainingAnalytics = lazy(() => import('../learning/TrainingAnalytics'));
const ResultExports = lazy(() => import('../training/ResultExports'));
const EmployeeImports = lazy(() => import('../organization/EmployeeImports'));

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

// 路由按工作台分组，业务页面按需加载；现有外部链接仍使用原路径。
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
      <Route element={<Suspense fallback={<Spin />}><Outlet /></Suspense>}>
        <Route index element={<Plans />} />
        <Route path="new" element={<Plans page="new" />} />
        <Route path="new/quick" element={<Plans page="quick" />} />
        <Route path="approvals" element={<Plans page="approvals" />} />
        <Route path="transfers" element={<Plans page="transfers" />} />
        <Route path=":id" element={<Plans page="detail" />} />
      </Route>
      <Route path="*" element={<Navigate to="/admin/plans" replace />} />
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

export function EltdRoutes() {
  return <RouterProvider router={router} />;
}
