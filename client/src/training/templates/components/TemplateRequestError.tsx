// 显示培养模板列表和版本页面的请求错误。
import { Alert } from 'antd';

export function RequestError({ error }: { error: unknown }) {
  if (!error) return null;
  const message = typeof error === 'object' && 'message' in error ? String(error.message) : '请求失败，请重试';
  return <Alert showIcon type="error" title={message} />;
}
