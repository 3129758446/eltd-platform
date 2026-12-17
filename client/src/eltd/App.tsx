import { Alert, Button, ConfigProvider, Layout, Space, Spin, Typography } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { useGetReadinessQuery } from './api';

function Workspace({ title }: { title: string }) {
  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Content style={{ padding: 24 }}>
        <Space orientation="vertical" size="middle">
          <Space>
            <Link to="/admin">管理端</Link>
            <Link to="/learning">员工端</Link>
          </Space>
          <Typography.Title level={2}>{title}</Typography.Title>
          <Outlet />
        </Space>
      </Layout.Content>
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

export function EltdApp() {
  return (
    <ConfigProvider locale={zhCN}>
      <BrowserRouter>
        <Routes>
          <Route path="/admin" element={<Workspace title="培训管理端" />}>
            <Route index element={<ServiceStatus />} />
          </Route>
          <Route path="/learning" element={<Workspace title="员工学习端" />}>
            <Route index element={<ServiceStatus />} />
          </Route>
          <Route path="*" element={<Navigate replace to="/admin" />} />
        </Routes>
      </BrowserRouter>
    </ConfigProvider>
  );
}
