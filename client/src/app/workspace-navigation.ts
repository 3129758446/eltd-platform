// 根据会话权限生成业务导航，并按当前路径匹配选中项。
import { AppstoreOutlined, ApartmentOutlined, BarChartOutlined, BookOutlined, CalendarOutlined, DashboardOutlined,
  FileDoneOutlined, FolderOpenOutlined, IdcardOutlined, ReadOutlined, SolutionOutlined, TeamOutlined,
  UnorderedListOutlined } from '@ant-design/icons';
import type { CurrentUser } from '../api/session';
import { canManage, canReplaceMentors, canUsePlans, canUseWorkbench } from './access';
import type { getJobAccess } from './access';

type NavigationItem = { text: string; href: string; icon: typeof AppstoreOutlined; visible: boolean; exact?: boolean; match?: string };

export function getWorkspaceNavigation(user: CurrentUser, { canPublish, canImport, canExport }: ReturnType<typeof getJobAccess>) {
  const manage = canManage(user);
  const resources = manage && user.permissionCodes.includes('resource:read');
  const navigation: { label: string; items: NavigationItem[] }[] = [
    { label: '工作区', items: [
      { text: '管理端', href: '/admin', icon: AppstoreOutlined, visible: manage, exact: true },
      { text: '待办工作台', href: '/workbench', icon: DashboardOutlined, visible: canUseWorkbench(user) },
    ] },
    { label: '培训管理', items: [
      { text: '培训计划', href: '/admin/plans', icon: CalendarOutlined, visible: canUsePlans(user) },
      { text: '培养模板', href: '/admin/templates', icon: SolutionOutlined,
        visible: manage && user.permissionCodes.includes('training:template:read') },
      { text: '课程管理', href: '/admin/resources/courses', icon: BookOutlined, visible: resources },
      { text: '课程分类', href: '/admin/resources/categories', icon: FolderOpenOutlined, visible: resources },
      { text: '导师审核', href: '/admin/reviews', icon: FileDoneOutlined, visible: user.permissionCodes.includes('practice:review') },
      { text: '导师替换', href: '/admin/mentor-assignments', icon: TeamOutlined, visible: canReplaceMentors(user) },
    ] },
    { label: '组织与运营', items: [
      { text: '组织人员', href: '/admin/organization', icon: ApartmentOutlined,
        visible: manage && (user.permissionCodes.some((code) => ['org:read', 'employee:read'].includes(code))
          || user.globalPermissionCodes.some((code) => ['system:users', 'system:roles', 'system:audit:read'].includes(code))) },
      { text: '培训统计', href: '/admin/analytics', icon: BarChartOutlined, visible: user.permissionCodes.includes('analytics:read') },
      { text: '作业任务中心', href: canPublish ? '/admin/jobs' : canImport ? '/admin/jobs/imports' : '/admin/jobs/exports',
        match: '/admin/jobs', icon: UnorderedListOutlined, visible: canPublish || canImport || canExport },
    ] },
    { label: '员工学习', items: [
      { text: '员工端', href: '/learning', icon: ReadOutlined, visible: Boolean(user.employeeId) },
      { text: '我的培训档案', href: '/learning/profile', icon: IdcardOutlined, visible: Boolean(user.employeeId) },
    ] },
  ];
  return navigation.map(({ label, items }) => ({ label, items: items.filter(({ visible }) => visible) }));
}

// 同时匹配学习首页与档案时，优先选择路径更具体的入口。
export function getActiveNavigation(groups: ReturnType<typeof getWorkspaceNavigation>, pathname: string) {
  return groups.flatMap(({ label, items }) => items.map((item) => ({ ...item, group: label })))
    .filter(({ href, match, exact }) => pathname === (match ?? href) || (!exact && pathname.startsWith((match ?? href) + '/')))
    .sort((left, right) => (right.match ?? right.href).length - (left.match ?? left.href).length)[0];
}
