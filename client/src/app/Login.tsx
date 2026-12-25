import { AppstoreOutlined, ArrowRightOutlined, BookOutlined, CheckCircleOutlined, LockOutlined, UserOutlined } from '@ant-design/icons';
import { Alert, Button, Form, Input, Typography } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLoginMutation } from '../api';
import { canManage, canReplaceMentors, canUsePlans, canUseWorkbench } from './access';

export function Login() {
  const [login, state] = useLoginMutation();
  const navigate = useNavigate();
  const { state: arrival } = useLocation();
  const submit = async (credentials: { username: string; password: string }) => {
    const result = await login(credentials);
    if ('data' in result && result.data) {
      const user = result.data.user;
      navigate(canUseWorkbench(user) ? '/workbench' : canManage(user) ? '/admin' : user.permissionCodes.includes('analytics:read') ? '/admin/analytics' : user.employeeId ? '/learning' :
        canUsePlans(user) ? '/admin/plans' : ['employee:manage', 'employee:import', 'job:read'].every((code) => user.permissionCodes.includes(code)) ? '/admin/jobs/imports' :
          canReplaceMentors(user) ? '/admin/mentor-assignments' : '/learning', { replace: true });
    }
  };
  const message = state.error && 'message' in state.error ? state.error.message : '登录失败';

  return (
    <main className="eltd-login">
      <section className="eltd-login-brand" aria-label="ELTD 企业培训平台">
        <div className="eltd-brand"><span className="eltd-brand-icon"><AppstoreOutlined aria-hidden="true" /></span> ELTD</div>
        <div className="eltd-login-intro">
          <h1>企业培训<br />管理平台</h1>
        </div>
        <div className="eltd-login-art" aria-hidden="true">
          <div className="eltd-art-sheet eltd-art-sheet-back" />
          <div className="eltd-art-sheet eltd-art-sheet-front">
            <span className="eltd-art-book"><BookOutlined /></span>
            <span className="eltd-art-bar" />
            <span className="eltd-art-bar eltd-art-bar-short" />
            <span className="eltd-art-check"><CheckCircleOutlined /></span>
          </div>
        </div>
      </section>
      <section className="eltd-login-main" aria-labelledby="eltd-login-title">
        <div className="eltd-login-form">
          <Typography.Title id="eltd-login-title" level={2}>登录工作台</Typography.Title>
          {arrival?.passwordChanged && <Alert type="success" showIcon title="密码已修改，请使用新密码登录" style={{ marginBottom: 16 }} />}
          {arrival?.sessionExpired && <Alert type="warning" showIcon title="登录已过期，请重新登录" style={{ marginBottom: 16 }} />}
          <Form layout="vertical" onFinish={submit} size="large" requiredMark={false}>
            <Form.Item label="工号 / 管理员用户名" name="username" rules={[{ required: true }]}>
              <Input prefix={<UserOutlined />} autoComplete="username" maxLength={64} placeholder="输入工号或管理员用户名" />
            </Form.Item>
            <Form.Item label="密码" name="password" rules={[{ required: true }, { max: 128, message: '密码最多 128 个字符' }]}>
              <Input.Password prefix={<LockOutlined />} autoComplete="current-password" placeholder="输入密码" />
            </Form.Item>
            {state.isError && <Alert type="error" showIcon title={message} style={{ marginBottom: 16 }} />}
            <Button type="primary" htmlType="submit" loading={state.isLoading} block icon={<ArrowRightOutlined aria-hidden="true" />}
              iconPlacement="end">登录</Button>
          </Form>
        </div>
      </section>
    </main>
  );
}
