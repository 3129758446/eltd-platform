import { Alert, Button, Space } from 'antd';

export function RouteError() {
  // 浏览器会缓存失败的动态导入，整页重新加载才能重新请求模块。
  return <main style={{ maxWidth: 640, margin: '48px auto', padding: '0 24px' }}>
    <Alert type="error" showIcon title="页面加载失败" description="请重新加载当前页面，或返回首页继续操作。" />
    <Space wrap style={{ marginTop: 16 }}>
      <Button type="primary" onClick={() => window.location.reload()}>重新加载</Button>
      <Button href="/">返回首页</Button>
    </Space>
  </main>;
}
