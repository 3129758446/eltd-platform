// 根据在用状态显示统一标签。
import { Tag } from 'antd';
import { statusLabel } from '../utils/active-status';
import type { ActiveStatus } from '../utils/active-status';

export function StatusTag({ status }: { status: ActiveStatus }) {
  return <Tag color={status === 'ACTIVE' ? 'success' : 'default'}>{statusLabel(status)}</Tag>;
}
