import { Alert, Button, Space } from 'antd';

export function RouteError() {
  return <main style={{ maxWidth: 640, margin: '48px auto', padding: '0 24px' }}>
    <Alert type="error" showIcon title="页面加载失败" description="请重新加载当前页面，或返回首页继续操作。" />
    <Space wrap style={{ marginTop: 16 }}>
      {/* 已拒绝的动态导入会在当前页面中缓存，重新加载才能再次请求模块。 */}
      <Button type="primary" onClick={() => window.location.reload()}>重新加载</Button>
      <Button href="/">返回首页</Button>
    </Space>
  </main>;
}
