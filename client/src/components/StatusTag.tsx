// 根据在用状态显示统一标签。
import { Tag } from 'antd';
import { statusLabel } from '@/utils/active-status';
import type { Status } from '@/api/types';

export function StatusTag({ status }: { status: Status }) {
  return <Tag color={status === 'ACTIVE' ? 'success' : 'default'}>{statusLabel(status)}</Tag>;
}
