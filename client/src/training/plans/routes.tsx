// 按入口权限分流培训计划子页面并按需加载。
import { Alert } from 'antd';
import { lazy } from 'react';
import { useGetCurrentUserQuery } from '../../api';

const PlanList = lazy(() => import('./pages/PlanListPage'));
const CreatePlan = lazy(() => import('./pages/CreatePlanPage'));
const QuickCreatePlan = lazy(() => import('./pages/QuickCreatePlanPage'));
const ApprovalList = lazy(() => import('./pages/ApprovalListPage'));
const TransferList = lazy(() => import('./pages/TransferListPage'));
const PlanRoute = lazy(() => import('./pages/PlanDetailPage'));

// 详情按资源权限读取，列表入口按创建、审批、接管权限依次分流。
export default function PlanRoutes({ page = 'list' }: {
  page?: 'list' | 'new' | 'quick' | 'approvals' | 'transfers' | 'detail';
}) {
  const { data } = useGetCurrentUserQuery();
  const canCreate = Boolean(data?.permissionCodes.includes('training:plan:create'));
  const canApprove = Boolean(data?.permissionCodes.includes('training:plan:approve'));
  const canTransfer = Boolean(data?.permissionCodes.includes('training:plan:transfer-owner'));
  const canDirectPublish = canCreate && Boolean(data?.permissionCodes.includes('training:plan:direct-publish'));
  if (!canCreate && !canApprove && !canTransfer) return <Alert type="warning" title="无培训计划权限" />;
  switch (page) {
    case 'new':
      return canCreate ? <CreatePlan /> : <Alert type="warning" title="当前账号没有创建培训计划的权限" />;
    case 'quick':
      return canDirectPublish ? <QuickCreatePlan /> : <Alert type="warning" title="当前账号没有快速下发权限" />;
    case 'approvals':
      return canApprove ? <ApprovalList canCreate={canCreate} canTransfer={canTransfer} /> :
        <Alert type="warning" title="当前账号没有培训计划审批权限" />;
    case 'transfers':
      return canTransfer ? <TransferList canCreate={canCreate} canApprove={canApprove} /> :
        <Alert type="warning" title="当前账号没有培训计划接管权限" />;
    case 'detail':
      return <PlanRoute />;
    case 'list':
      if (canCreate) return <PlanList canApprove={canApprove} canTransfer={canTransfer} canDirectPublish={canDirectPublish} />;
      if (canApprove) return <ApprovalList canCreate={false} canTransfer={canTransfer} />;
      return <TransferList canCreate={false} canApprove={false} />;
  }
}
