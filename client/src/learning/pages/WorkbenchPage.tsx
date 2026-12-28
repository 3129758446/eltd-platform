// 读取待办路由范围，根据当前权限选择总览或明细。
import { useParams, useSearchParams } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../../api';
import { BackButton } from '../../app/BackButton';
import { WorkbenchDetails } from '../components/WorkbenchDetails';
import { WorkbenchOverview } from '../components/WorkbenchOverview';

export default function WorkbenchPage() {
  const { section } = useParams();
  const [params] = useSearchParams();
  const { data: user } = useGetCurrentUserQuery();
  const permissions = user?.permissionCodes ?? [];
  const approve = permissions.includes('training:plan:approve');
  const review = permissions.includes('practice:review');
  const manage = permissions.includes('training:plan:create');
  const close = manage && permissions.includes('training:plan:close');
  const filters = { planId: params.get('planId') || undefined, deptId: params.get('deptId') || undefined };
  const suffix = params.size ? '?' + params.toString() : '';
  if (!section) return <WorkbenchOverview key={suffix} filters={filters} suffix={suffix}
    approve={approve} review={review} manage={manage} close={close} />;
  const showExpired = section === 'expired-reviews' && (review || manage);
  const showClosures = section === 'closures' && close;
  if (!showClosures && !showExpired) return <BackButton to={'/workbench' + suffix} label="返回待办工作台" />;
  // 范围与明细类型改变时回到第一页，并重新读取与当前权限对应的列表。
  return <WorkbenchDetails key={section + ':' + params.toString()} filters={filters} suffix={suffix} showClosures={showClosures} />;
}
