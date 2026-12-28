// 编辑培养阶段及其任务列表，提供排序与移除操作。
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Button, Form, Input, Space, Card, InputNumber } from 'antd';
import { memo, useMemo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { selectWritable, editorActions, newRead, selectContent } from '../model/template-editor-state';
import type { EditorRoot } from '../model/template-editor-state';
import { moveWithArrow } from '../model/template-order';
import type { DragData } from '../model/template-order';
import { Ordering } from './TemplateOrdering';
import { TaskCard } from './TemplateTaskCard';

// 阶段排序使用稳定 ID，任务卡片继续按各自 ID 读取内容。
export const StageCard = memo(function StageCard({ id, index, count }: { id: string; index: number; count: number }) {
  const stage = useSelector((state: EditorRoot) => selectContent(state)?.stages.entities[id]);
  const taskCount = useSelector((state: EditorRoot) => selectContent(state)?.tasks.ids.length ?? 0);
  const writable = useSelector(selectWritable);
  const dispatch = useDispatch();
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: 'stage:' + id, data: { kind: 'stage', id, stageId: id, index, count: stage?.taskIds.length ?? 0 } satisfies DragData, disabled: !writable,
  });
  const taskOrder = useMemo(() => stage?.taskIds.map((taskId) => 'task:' + taskId) ?? [], [stage?.taskIds]);
  if (!stage) return null;
  const label = '阶段 ' + (index + 1);
  const move = (position: number) => dispatch(editorActions.edited({ type: 'moveStage', id, index: position }));
  return <div id={'stage-' + id} ref={setNodeRef}
    style={{ transform: CSS.Transform.toString(transform), transition, position: 'relative', zIndex: isDragging ? 2 : undefined }}>
    <Card title={label} extra={writable && <Space wrap>
      <Button ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={'拖动' + label} aria-keyshortcuts="ArrowUp ArrowDown"
        onKeyDown={(event) => moveWithArrow(event, index, move)}>拖动</Button>
      <Ordering label={label} index={index} count={count} onMove={move}
        onRemove={() => dispatch(editorActions.edited({ type: 'removeStage', id }))} />
    </Space>}>
      <Form.Item label="阶段标题"><Input aria-label="阶段标题" maxLength={120} value={stage.title}
        onChange={(e) => dispatch(editorActions.edited({ type: 'updateStage', id, patch: { title: e.target.value }, group: id + ':title' }))}
        onBlur={() => dispatch(editorActions.endEditGroup())} /></Form.Item>
      <Form.Item label="建议天数"><InputNumber aria-label="建议天数" min={1} max={365} precision={0} value={stage.suggestedDays}
        onChange={(suggestedDays) => dispatch(editorActions.edited({ type: 'updateStage', id, patch: { suggestedDays }, group: id + ':days' }))}
        onBlur={() => dispatch(editorActions.endEditGroup())} /></Form.Item>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <SortableContext items={taskOrder} strategy={verticalListSortingStrategy}>
          {stage.taskIds.map((taskId, taskIndex) => <TaskCard key={taskId} id={taskId} stageId={id} index={taskIndex} count={stage.taskIds.length} />)}
        </SortableContext>
        {writable && <Button disabled={taskCount >= 100}
          onClick={() => dispatch(editorActions.edited({ type: 'addTask', stageId: id, task: newRead() }))}>添加任务</Button>}
      </Space>
    </Card>
  </div>;
});
