/* 
模块：登录页
定位：提供用户名/密码登录表单与错误反馈，调用路由层传入的 onLogin
数据流：提交 -> onLogin(username, password) -> 失败使用 setError 展示错误
用法：受保护路由外单独路由，登录成功后由路由跳转到 /dashboard
*/
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Flex, Form, Input, Layout, Typography } from 'antd';
import { useState } from 'react';
import { appErrorMessage } from '../utils/text';

export function LoginPage({
  onLogin,
  error,
  setError,
}: {
  onLogin: (username: string, password: string) => Promise<void>;
  error: string;
  setError: (value: string) => void;
}) {
  const [submitting, setSubmitting] = useState(false);

  return (
    <Layout>
      <Flex className="full-height" align="center" justify="center">
        <Card className="login-card" title="在线学习管理平台">
          <Form
            layout="vertical"
            initialValues={{ username: 'admin', password: 'admin123' }}
            onFinish={async (values: { username: string; password: string }) => {
              setSubmitting(true);
              setError('');
              try {
                await onLogin(values.username.trim(), values.password);
              } catch (requestError) {
                setError(appErrorMessage(requestError));
              } finally {
                setSubmitting(false);
              }
            }}
          >
            <Form.Item name="username" rules={[{ required: true, message: '请输入用户名' }]}>
              <Input
                prefix={<UserOutlined />}
                placeholder="请输入用户名"
                autoComplete="username"
              />
            </Form.Item>

            <Form.Item name="password" rules={[{ required: true, message: '请输入密码' }]}>
              <Input.Password
                prefix={<LockOutlined />}
                placeholder="请输入密码"
                autoComplete="current-password"
              />
            </Form.Item>

            {error ? <Alert style={{ marginBottom: 16 }} type="error" showIcon message={error} /> : null}

            <Button
              htmlType="submit"
              loading={submitting}
              type="primary"
              block
            >
              登 录
            </Button>
          </Form>

          <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
            测试账号：admin / admin123 | teacher / 123456 | student / 123456
          </Typography.Paragraph>
        </Card>
      </Flex>
    </Layout>
  );
}
