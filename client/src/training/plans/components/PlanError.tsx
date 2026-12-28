// 展示培训计划读取和提交错误。
import { Alert } from 'antd';

export function PlanError({ error }: { error: unknown }) {
  if (!error) return null;
  const title = typeof error === 'object' && 'message' in error ? String(error.message) : '请求失败';
  return <Alert type="error" showIcon title={title} />;
}
