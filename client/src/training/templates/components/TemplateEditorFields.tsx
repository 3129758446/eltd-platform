// 组装模板字段及阶段列表，处理阶段与任务的拖拽编排。
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Button, Form, Space } from 'antd';
import { memo, useMemo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { selectWritable, editorActions, newRead, selectContent } from '../model/template-editor-state';
import type { EditorRoot } from '../model/template-editor-state';
import { selectStageOrder, collisions } from '../model/template-order';
import type { DragData } from '../model/template-order';
import { HeaderFields } from './TemplateHeaderFields';
import { StageCard } from './TemplateStageCard';

const screenReaderInstructions = {
  draggable: '聚焦拖动手柄后，用上下方向键排序。也可以使用上移、下移和移动到阶段按钮。',
};

export const EditorFields = memo(function EditorFields() {
  const order = useSelector(selectStageOrder);
  const taskCount = useSelector((state: EditorRoot) => selectContent(state)?.tasks.ids.length ?? 0);
  const writable = useSelector(selectWritable);
  const dispatch = useDispatch();
  const stageOrder = useMemo(() => order?.map((id) => 'stage:' + id) ?? [], [order]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  if (!order) return null;

  // 在投放完成时提交一次排序动作，鼠标移动期间不更改草稿和撤销历史。
  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const source = active.data.current as DragData | undefined;
    const target = over.data.current as DragData | undefined;
    if (!source || !target) return;
    const id = source.id;
    if (source.kind === 'stage' && target.kind === 'stage') {
      dispatch(editorActions.edited({ type: 'moveStage', id, index: target.index }));
    } else if (source.kind === 'task') {
      const index = target.kind === 'task' ? target.index : target.count - Number(source.stageId === target.stageId);
      dispatch(editorActions.edited({ type: 'moveTask', id, stageId: source.stageId, targetId: target.stageId, index }));
    }
  }

  return <Form layout="vertical" disabled={!writable}>
    <HeaderFields />
    <div id="template-stages">
      <DndContext sensors={sensors} collisionDetection={collisions} onDragEnd={onDragEnd}
        accessibility={{ screenReaderInstructions, announcements: { onDragStart: () => '已开始拖动',
          onDragOver: ({ over }) => over ? '已到达可投放位置' : '当前位置不可投放',
          onDragEnd: ({ over }) => over ? '已完成拖动' : '未移动项目', onDragCancel: () => '已取消拖动' } }}>
        <Space orientation="vertical" style={{ width: '100%' }}>
          <SortableContext items={stageOrder} strategy={verticalListSortingStrategy}>
            {order.map((id, index) => <StageCard key={id} id={id} index={index} count={order.length} />)}
          </SortableContext>
          {writable && <Button disabled={order.length >= 10 || taskCount >= 100} onClick={() =>
            dispatch(editorActions.edited({ type: 'addStage', stage: { id: crypto.randomUUID(), title: '', suggestedDays: null, taskIds: [] },
              task: newRead() }))}>添加阶段</Button>}
        </Space>
      </DndContext>
    </div>
  </Form>;
});
