import { ApartmentOutlined, BookOutlined, CalendarOutlined, DashboardOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, Card, Col, Row, Space, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useGetCurrentUserQuery, useGetReadinessQuery } from '../api';
import { canUsePlans, canUseWorkbench } from './access';

export default function AdminHome() {
  const { data: user } = useGetCurrentUserQuery();
  const { data, isFetching, isError, refetch } = useGetReadinessQuery();
  if (!user) return null;
  const has = (code: string) => user.permissionCodes.includes(code);
  const shortcuts = [
    { label: '待办工作台', to: '/workbench', icon: DashboardOutlined, visible: canUseWorkbench(user), description: '查看待审批、待审核与待处理事项' },
    { label: '培训计划', to: '/admin/plans', icon: CalendarOutlined, visible: canUsePlans(user),
      description: has('training:plan:create') ? '创建计划并查看审批和下发进度' : '查看待处理的培训计划' },
    { label: '培养模板', to: '/admin/templates', icon: BookOutlined, visible: has('training:template:read'), description: '查看已发布模板及培养任务' },
    { label: '组织人员', to: '/admin/organization', icon: ApartmentOutlined, visible: has('org:read') || has('employee:read') ||
      user.globalPermissionCodes.some((code) => ['system:roles', 'system:audit:read'].includes(code)), description: '查看部门、岗位和员工信息' },
  ];
  return <Space className="eltd-admin-home" orientation="vertical" size="large">
    <Row gutter={[16, 16]}>
      {shortcuts.filter(({ visible }) => visible).map(({ label, to, icon: Icon, description }) => (
        <Col key={to} xs={24} sm={12} xl={6}>
          <Card size="small" className="eltd-admin-shortcut">
            <Space orientation="vertical" size={8}>
              <Link to={to}><Space><Icon aria-hidden="true" />{label}</Space></Link>
              <Typography.Text type="secondary">{description}</Typography.Text>
            </Space>
          </Card>
        </Col>
      ))}
    </Row>
    <Card size="small">
      <Space wrap>
        <Typography.Text strong>系统状态</Typography.Text>
        {isFetching ? <Tag>检查中</Tag> : isError ? <Tag color="error">服务未就绪</Tag> :
          data?.status === 'UP' ? <Tag color="success">运行正常</Tag> : <Tag color="warning">服务降级</Tag>}
        <Button size="small" type="text" icon={<ReloadOutlined />} loading={isFetching}
          onClick={() => { void refetch(); }}>重新检查</Button>
      </Space>
    </Card>
  </Space>;
}
