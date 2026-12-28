// 维护受保护工作区的布局、会话过期与退出交互。
import { AppstoreOutlined, LogoutOutlined, MenuFoldOutlined, MenuOutlined, MenuUnfoldOutlined, UserOutlined } from '@ant-design/icons';
import { Alert, Avatar, Button, Drawer, Grid, Layout, Modal, Space, Spin, Typography } from 'antd';
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useDispatch } from 'react-redux';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { eltdApi, useGetCurrentUserQuery, useLogoutMutation } from '../api';
import { eltdSession } from '../api/session';
import { WorkspaceDraftContext } from './workspace-draft';
import { canManage, canReplaceMentors, canUsePlans, canUseWorkbench, getJobAccess } from './access';
import { PersonalAccount } from './PersonalAccount';

import { WorkspaceNavigation } from './WorkspaceNavigation';
import { getActiveNavigation, getWorkspaceNavigation } from './workspace-navigation';

export function Workspace({ title, learning = false, review = false, workbench = false, plans = false, analytics = false, mentors = false, jobs }: {
  title: string; learning?: boolean; review?: boolean; workbench?: boolean; plans?: boolean; analytics?: boolean; mentors?: boolean;
  jobs?: 'publish' | 'import' | 'export';
}) {
  const { data: user, error, isFetching, refetch } = useGetCurrentUserQuery(undefined, {
    refetchOnMountOrArgChange: true, refetchOnFocus: true, refetchOnReconnect: true,
  });
  const [logout, logoutState] = useLogoutMutation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const draftChanged = useRef(false);
  const draftState = useMemo(() => ({
    isDirty: () => draftChanged.current,
    setDirty: (value: boolean) => { draftChanged.current = value; },
  }), []);
  const [confirmLogout, setConfirmLogout] = useState<{ unsavedDraft: boolean } | null>(null);
  const [collapsed, setCollapsed] = useState(() => sessionStorage.getItem('eltd:sidebar-collapsed') === 'true');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const desktop = Grid.useBreakpoint().lg;
  const deadline = useSyncExternalStore(eltdSession.subscribe, eltdSession.getSessionDeadline);
  useEffect(() => {
    if (deadline === -1) {
      draftChanged.current = false;
      void navigate('/login', { replace: true, state: { sessionExpired: true } });
      dispatch(eltdApi.util.resetApiState());
      return;
    }
    if (!deadline) return;
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      const remaining = deadline - Date.now();
      if (remaining <= 0) eltdSession.expireIfDue(deadline);
      else timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [deadline, dispatch, navigate]);

  if (deadline === -1) return <Spin />;
  if (isFetching && !user) return <Spin />;
  if (error && 'status' in error && error.status === 401) return <Navigate to="/login" replace />;
  if (error || !user) {
    return <Alert type="error" showIcon title="无法读取登录状态" action={<Button onClick={refetch}>重试</Button>} />;
  }
  const jobAccess = getJobAccess(user);
  const { canPublish, canImport, canExport } = jobAccess;
  // 每类工作台使用自己的业务权限，部门角色也能进入授权页面。
  const allowed = review ? user.permissionCodes.includes('practice:review') : learning ? Boolean(user.employeeId) :
    workbench ? canUseWorkbench(user) : plans ? canUsePlans(user) :
      jobs ? { publish: canPublish, import: canImport, export: canExport }[jobs] :
      analytics ? user.permissionCodes.includes('analytics:read') : mentors ? canReplaceMentors(user) : canManage(user);

  const groups = getWorkspaceNavigation(user, jobAccess);
  const selected = getActiveNavigation(groups, pathname);

  const returnToLogin = (passwordChanged = false) => {
    draftChanged.current = false;
    // 先卸载受保护页面，再清理缓存，避免会话查询抢先触发一次登录跳转。
    void navigate('/login', { replace: true, flushSync: true, state: passwordChanged ? { passwordChanged: true } : undefined });
    dispatch(eltdApi.util.resetApiState());
  };

  const signOut = async () => {
    const result = await logout();
    if ('error' in result) return;
    returnToLogin();
  };

  return (
    <Layout className={collapsed ? 'eltd-workspace eltd-workspace-collapsed' : 'eltd-workspace'}>
      <aside className="eltd-sidebar">
        <div className="eltd-brand">
          <span className="eltd-brand-icon"><AppstoreOutlined aria-hidden="true" /></span>
          <div>ELTD <small>企业培训平台</small></div>
        </div>
        <WorkspaceNavigation id="eltd-desktop-nav" groups={groups} activeHref={selected?.href} />
      </aside>
      <Layout className="eltd-workspace-body">
        <Layout.Header className="eltd-topbar">
          <div className="eltd-topbar-context">
            <Button type="text" className="eltd-nav-toggle"
              icon={desktop ? collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined /> : <MenuOutlined />}
              aria-label={desktop ? collapsed ? '展开侧栏' : '收起侧栏' : '打开业务导航'}
              aria-controls={desktop ? 'eltd-desktop-nav' : 'eltd-mobile-nav'}
              aria-expanded={desktop ? !collapsed : mobileNavOpen} onClick={() => {
                if (!desktop) {
                  setMobileNavOpen(true);
                  return;
                }
                sessionStorage.setItem('eltd:sidebar-collapsed', String(!collapsed));
                setCollapsed(!collapsed);
              }} />
            <span>{selected?.group ?? '企业培训平台'}</span>
          </div>
          <Space className="eltd-topbar-actions" size={4}>
            <Avatar aria-hidden="true" size="small" icon={<UserOutlined />} className="eltd-user-avatar" />
            <Typography.Text className="eltd-account">{user.displayName}</Typography.Text>
            <PersonalAccount user={user} hasUnsavedDraft={draftState.isDirty} disabled={logoutState.isLoading}
              onPasswordChanged={() => returnToLogin(true)} />
            <Button type="text" icon={<LogoutOutlined aria-hidden="true" />} loading={logoutState.isLoading} onClick={() => {
              logoutState.reset();
              setConfirmLogout({ unsavedDraft: draftChanged.current });
            }}>退出登录</Button>
          </Space>
        </Layout.Header>
        <Layout.Content className="eltd-content">
          <Typography.Title level={2} className="eltd-page-title">{selected?.text ?? title}</Typography.Title>
          {jobs && <nav aria-label="作业类型" className="eltd-job-nav">
            <Space wrap>
              {canPublish && <Link to="/admin/jobs" aria-current={jobs === 'publish' ? 'page' : undefined}>计划下发</Link>}
              {canImport && <Link to="/admin/jobs/imports" aria-current={jobs === 'import' ? 'page' : undefined}>员工导入</Link>}
              {canExport && <Link to="/admin/jobs/exports" aria-current={jobs === 'export' ? 'page' : undefined}>结果导出</Link>}
            </Space>
          </nav>}
          {allowed ? <WorkspaceDraftContext.Provider key={user.authorizationVersion ?? user.id} value={draftState}>
            {/* 加载业务页面时保留导航和会话操作。 */}
            <Suspense fallback={<Spin />}><Outlet /></Suspense>
          </WorkspaceDraftContext.Provider> : <Alert type="warning" showIcon title="没有此工作台的访问权限" />}
          <Modal open={confirmLogout !== null} title="确认退出登录？"
            okText={confirmLogout?.unsavedDraft ? '放弃修改并退出' : '确认退出'} cancelText="取消"
            okButtonProps={{ danger: true }} onOk={signOut} confirmLoading={logoutState.isLoading}
            cancelButtonProps={{ disabled: logoutState.isLoading }} closable={!logoutState.isLoading}
            keyboard={!logoutState.isLoading} mask={{ closable: false }}
            onCancel={() => { if (!logoutState.isLoading) setConfirmLogout(null); }}>
            <Space orientation="vertical">
              <Typography.Text>{confirmLogout?.unsavedDraft
                ? '退出后，当前表单中未保存的内容将丢失。'
                : '退出后需要重新登录才能继续使用工作台。'}</Typography.Text>
              {logoutState.isError && <Alert type="error" showIcon title="退出失败，请重试" />}
            </Space>
          </Modal>
        </Layout.Content>
      </Layout>
      <Drawer title="业务导航" className="eltd-nav-drawer" placement="left" size="min(16rem, 92vw)" open={desktop === false && mobileNavOpen}
        onClose={() => setMobileNavOpen(false)} styles={{ body: { background: 'var(--eltd-nav)', padding: '12px 14px' } }}>
        <WorkspaceNavigation id="eltd-mobile-nav" groups={groups} activeHref={selected?.href}
          onNavigate={() => setMobileNavOpen(false)} />
      </Drawer>
    </Layout>
  );
}
