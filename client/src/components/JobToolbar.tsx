// 为作业页面提供统一的返回和刷新入口。
import { Button, Space } from 'antd';
import { BackButton } from '../app/BackButton';

export function JobToolbar({ backTo, backLabel, refreshLabel = '刷新作业', refreshing, onRefresh }: {
  backTo: string; backLabel: string; refreshLabel?: string; refreshing: boolean; onRefresh: () => void;
}) {
  return <Space wrap>
    <BackButton to={backTo} label={backLabel} />
    <Button loading={refreshing} onClick={onRefresh}>{refreshLabel}</Button>
  </Space>;
}
