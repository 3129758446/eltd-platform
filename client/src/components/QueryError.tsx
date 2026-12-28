// 将接口或操作错误渲染为一致的提示，保留服务端可读信息。
import { Alert } from 'antd';

function errorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return '操作失败，请重试';
}

export function QueryError({ error }: { error: unknown }) {
  return error ? <Alert type="error" showIcon title={errorMessage(error)} /> : null;
}
