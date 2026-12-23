import { Alert, Button, Card, Form, Input, Layout } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useLoginMutation } from '../api';
import { canManage, canReplaceMentors, canUsePlans, canUseWorkbench } from './access';

export function Login() {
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
