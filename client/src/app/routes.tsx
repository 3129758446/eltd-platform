// 声明应用路由和工作台入口，业务页面在进入对应路由时加载。
import { lazy } from 'react';
import { createBrowserRouter, createRoutesFromElements, Navigate, Route, RouterProvider } from 'react-router-dom';
import { Login } from './Login';
import { RouteError } from './RouteError';
import { Workspace } from './Workspace';
import PlanRoutes from '../training/plans/routes';
import TemplateRoutes from '../training/templates/routes';
import CourseRoutes from '../resources/routes';

const Organization = lazy(() => import('../organization/pages/OrganizationPage'));
const AdminHome = lazy(() => import('./AdminHome'));
const CourseCategories = lazy(() => import('../resources/pages/CourseCategoryPage'));
const MentorAssignments = lazy(() => import('../training/mentors/pages/MentorAssignmentsPage'));
const PublishJobList = lazy(() => import('../training/jobs/pages/PublishJobListPage'));
const PublishJobDetail = lazy(() => import('../training/jobs/pages/PublishJobDetailPage'));
const MyPlans = lazy(() => import('../learning/pages/MyLearningPage'));
const LearnerPlan = lazy(() => import('../learning/pages/LearnerPlanPage'));
const LearnerTask = lazy(() => import('../learning/pages/LearnerTaskPage'));
const ReviewQueue = lazy(() => import('../learning/pages/ReviewQueuePage'));
const ReviewDetails = lazy(() => import('../learning/pages/ReviewDetailPage'));
const Workbench = lazy(() => import('../learning/pages/WorkbenchPage'));
const TrainingProfile = lazy(() => import('../learning/pages/TrainingProfilePage'));
const TrainingAnalytics = lazy(() => import('../learning/pages/TrainingAnalyticsPage'));
const ResultExportList = lazy(() => import('../training/jobs/pages/ResultExportListPage'));
const ResultExportDetail = lazy(() => import('../training/jobs/pages/ResultExportDetailPage'));
const EmployeeImportList = lazy(() => import('../organization/pages/EmployeeImportListPage'));
const EmployeeImportDetail = lazy(() => import('../organization/pages/EmployeeImportDetailPage'));

// 路由按工作台分组，业务页面按需加载；现有外部链接仍使用原路径。
const routes = createRoutesFromElements(
  <>
    <Route path="/login" element={<Login />} />
    <Route path="/admin" element={<Workspace title="培训管理端" />}>
      <Route index element={<AdminHome />} />
      <Route path="organization" element={<Organization />} />
      <Route path="organization/employees/:employeeId/training-profile" element={<TrainingProfile />} />
      <Route path="resources/categories" element={<CourseCategories />} />
      <Route path="resources/courses/*" element={<CourseRoutes />} />
      <Route path="templates/*" element={<TemplateRoutes />} />
    </Route>
    <Route path="/admin/mentor-assignments" element={<Workspace title="导师替换" mentors />}>
      <Route index element={<MentorAssignments />} />
    </Route>
    <Route path="/admin/plans" element={<Workspace title="培训管理端" plans />}>
      <Route index element={<PlanRoutes />} />
      <Route path="new" element={<PlanRoutes page="new" />} />
      <Route path="new/quick" element={<PlanRoutes page="quick" />} />
      <Route path="approvals" element={<PlanRoutes page="approvals" />} />
      <Route path="transfers" element={<PlanRoutes page="transfers" />} />
      <Route path=":id" element={<PlanRoutes page="detail" />} />
      <Route path="*" element={<Navigate to="/admin/plans" replace />} />
    </Route>
    <Route path="/admin/analytics" element={<Workspace title="培训统计" analytics />}>
      <Route index element={<TrainingAnalytics />} />
    </Route>
    <Route path="/admin/jobs" element={<Workspace title="作业任务中心" jobs="publish" />}>
      <Route index element={<PublishJobList />} />
      <Route path=":id" element={<PublishJobDetail />} />
    </Route>
    <Route path="/admin/jobs/imports" element={<Workspace title="作业任务中心" jobs="import" />}>
      <Route index element={<EmployeeImportList />} />
      <Route path=":id" element={<EmployeeImportDetail />} />
    </Route>
    <Route path="/admin/jobs/exports" element={<Workspace title="作业任务中心" jobs="export" />}>
      <Route index element={<ResultExportList />} />
      <Route path=":id" element={<ResultExportDetail />} />
    </Route>
    <Route path="/workbench" element={<Workspace title="待办工作台" workbench />}>
      <Route index element={<Workbench />} />
      <Route path=":section" element={<Workbench />} />
    </Route>
    <Route path="/admin/reviews" element={<Workspace title="导师审核" review />}>
      <Route index element={<ReviewQueue />} />
      <Route path=":id" element={<ReviewDetails />} />
    </Route>
    <Route path="/learning" element={<Workspace title="员工学习端" learning />}>
      <Route index element={<MyPlans />} />
      <Route path="profile" element={<TrainingProfile />} />
      <Route path="plans/:id" element={<LearnerPlan />} />
      <Route path="tasks/:id" element={<LearnerTask />} />
    </Route>
    <Route path="*" element={<Navigate replace to="/admin" />} />
  </>,
);

const router = createBrowserRouter([{ errorElement: <RouteError />, children: routes }]);

export function EltdRoutes() {
  return <RouterProvider router={router} />;
}
