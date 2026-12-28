// 为阶段及任务提供共用的上移、下移与移除确认。
import { Button, Popconfirm } from 'antd';

// 方向按钮和拖拽最终调用同一个排序操作。
export function Ordering({ index, count, label, onMove, onRemove }: {
  index: number; count: number; label: string; onMove: (index: number) => void; onRemove: () => void;
}) {
  return <>
    <Button aria-label={label + '上移'} disabled={index === 0} onClick={() => onMove(index - 1)}>上移</Button>
    <Button aria-label={label + '下移'} disabled={index >= count - 1} onClick={() => onMove(index + 1)}>下移</Button>
    <Popconfirm title={`移除${label}？`} description={label.startsWith('阶段') ? '所属任务也会一并移除。' : undefined}
      okText="确认移除" okButtonProps={{ danger: true }} onConfirm={onRemove}>
      <Button aria-label={'移除' + label} danger>移除</Button>
    </Popconfirm>
  </>;
}
