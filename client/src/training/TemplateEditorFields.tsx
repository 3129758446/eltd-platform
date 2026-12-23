import { Button, Card, Form, Input, InputNumber, Popconfirm, Select, Space, Typography } from 'antd';
import { DndContext, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core';
import type { CollisionDetection, DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { memo, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useTemplateCourseOptionsQuery, useTemplatePositionOptionsQuery } from '../api/templates';
import { QueryError } from '../organization/fields';
import { editorActions, newRead, selectContent, selectWritable } from './template-editor-state';
import type { EditorRoot } from './template-editor-state';

type DragData = { kind: 'stage' | 'task'; id: string; stageId: string; index: number; count: number };
const stages = (root: EditorRoot) => selectContent(root)?.stageOrder;
const groupEnded = editorActions.endEditGroup;

// 阶段卡片包含任务卡片，检测时优先命中任务，空白区域可作为跨阶段投放目标。
const collisions: CollisionDetection = (args) => {
  const kind = args.active.data.current?.kind;
  const taskTargets = args.droppableContainers.filter(({ data }) => data.current?.kind === 'task');
  const stageTargets = args.droppableContainers.filter(({ data }) => data.current?.kind === 'stage');
  if (kind === 'stage') return pointerWithin({ ...args, droppableContainers: stageTargets });
  const hits = pointerWithin({ ...args, droppableContainers: taskTargets });
  return hits.length ? hits : pointerWithin({ ...args, droppableContainers: stageTargets });
};

// 聚焦拖动手柄时，方向键直接按顺序移动，避免依赖卡片高度或滚动位置。
function moveWithArrow(event: KeyboardEvent, index: number, onMove: (target: number) => void) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  onMove(index + (event.key === 'ArrowUp' ? -1 : 1));
}

function Ordering({ index, count, label, onMove, onRemove }: {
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

function CoursePicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [keyword, setKeyword] = useState('');
  const query = useTemplateCourseOptionsQuery(keyword);
  const options = query.error ? [] : query.currentData?.items.map((course) => ({
    value: course.id, label: course.title + ' v' + course.versionNo,
  })) ?? [];
  if (value && !options.some((option) => option.value === value)) options.push({ value, label: value });
  return <>
    <QueryError error={query.error} />
    <Select aria-label="阅读课程版本" showSearch={{ filterOption: false, onSearch: (entry) => setKeyword(entry.trim().slice(0, 100)) }}
      loading={query.isFetching} value={value || undefined} placeholder="搜索已发布课程版本" options={options} onChange={onChange} />
  </>;
}

function StageDestination({ from, onChange, label }: { from: string; onChange: (id: string) => void; label: string }) {
  const choices = useSelector(stages);
  return <Select aria-label={label + '移动到阶段'} placeholder="移动到阶段" value={undefined}
    options={choices?.flatMap((id, index) => id === from ? [] : [{ value: id, label: '阶段 ' + (index + 1) }])} onChange={onChange} />;
}

const TaskCard = memo(function TaskCard({ id, stageId, index, count }: { id: string; stageId: string; index: number; count: number }) {
  const task = useSelector((state: EditorRoot) => selectContent(state)?.tasks.entities[id]);
  const writable = useSelector(selectWritable);
  const dispatch = useDispatch();
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: 'task:' + id, data: { kind: 'task', id, stageId, index, count } satisfies DragData, disabled: !writable,
  });
  if (!task) return null;
  const label = '任务 ' + (index + 1);
  const saveTask = (value: typeof task, field?: string) =>
    dispatch(editorActions.edited({ type: 'updateTask', task: value, group: field ? id + ':' + field : undefined }));
  const move = (position: number) => dispatch(editorActions.edited({ type: 'moveTask', stageId, id, targetId: stageId, index: position }));
  return <div id={'task-' + id} ref={setNodeRef}
    style={{ transform: CSS.Transform.toString(transform), transition, position: 'relative', zIndex: isDragging ? 2 : undefined }}>
    <Card size="small" title={label} extra={writable && <Space wrap>
      <Button ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={'拖动' + label} aria-keyshortcuts="ArrowUp ArrowDown"
        onKeyDown={(event) => moveWithArrow(event, index, move)}>拖动</Button>
      <Ordering label={label} index={index} count={count} onMove={move}
        onRemove={() => dispatch(editorActions.edited({ type: 'removeTask', stageId, id }))} />
      <StageDestination from={stageId} label={label}
        onChange={(targetId) => dispatch(editorActions.edited({ type: 'moveTask', stageId, id, targetId }))} />
    </Space>}>
      <Form.Item label="任务标题"><Input aria-label="任务标题" maxLength={120} value={task.title}
        onChange={(e) => saveTask({ ...task, title: e.target.value }, 'title')} onBlur={() => dispatch(groupEnded())} /></Form.Item>
      <Form.Item label="任务类型"><Select aria-label="任务类型" value={task.type}
        options={[{ value: 'READ', label: '阅读' }, { value: 'PRACTICE', label: '实践' }]}
        onChange={(type) => {
          if (type === task.type) return;
          saveTask(type === 'READ' ? newRead(id, task.title) : { id, title: task.title, type, instructions: '', acceptanceCriteria: '' });
        }} /></Form.Item>
      {task.type === 'READ' ? <Form.Item label="课程版本">{writable
        ? <CoursePicker value={task.courseVersionId} onChange={(courseVersionId) => saveTask({ ...task, courseVersionId })} />
        : <Typography.Text>{task.courseVersionId}</Typography.Text>}</Form.Item> : <>
        <Form.Item label="实践说明"><Input.TextArea aria-label="实践说明" maxLength={5000} value={task.instructions}
          onChange={(e) => saveTask({ ...task, instructions: e.target.value }, 'instructions')} onBlur={() => dispatch(groupEnded())} /></Form.Item>
        <Form.Item label="验收条件"><Input.TextArea aria-label="验收条件" maxLength={5000} value={task.acceptanceCriteria}
          onChange={(e) => saveTask({ ...task, acceptanceCriteria: e.target.value }, 'criteria')} onBlur={() => dispatch(groupEnded())} /></Form.Item>
      </>}
    </Card>
  </div>;
});

const StageCard = memo(function StageCard({ id, index, count }: { id: string; index: number; count: number }) {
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
        onBlur={() => dispatch(groupEnded())} /></Form.Item>
      <Form.Item label="建议天数"><InputNumber aria-label="建议天数" min={1} max={365} precision={0} value={stage.suggestedDays}
        onChange={(suggestedDays) => dispatch(editorActions.edited({ type: 'updateStage', id, patch: { suggestedDays }, group: id + ':days' }))}
        onBlur={() => dispatch(groupEnded())} /></Form.Item>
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

const HeaderFields = memo(function HeaderFields() {
  const fields = useSelector((state: EditorRoot) => selectContent(state)?.fields);
  const writable = useSelector(selectWritable);
  const positions = useTemplatePositionOptionsQuery();
  const dispatch = useDispatch();
  if (!fields) return null;
  return <>
    <QueryError error={positions.error} />
    <Form.Item label="模板名称">
      <Input id="template-name" aria-label="模板名称" value={fields.name} maxLength={120}
        onChange={(e) => dispatch(editorActions.edited({ type: 'fields', patch: { name: e.target.value }, group: 'name' }))}
        onBlur={() => dispatch(groupEnded())} />
    </Form.Item>
    <Form.Item label="适用岗位">
      <Select aria-label="适用岗位" value={fields.positionId ?? undefined} allowClear
        loading={positions.isFetching} disabled={!writable || Boolean(positions.error)}
        options={positions.error ? [] : positions.data?.map((p) => ({ value: p.id, label: p.name, disabled: p.status !== 'ACTIVE' }))}
        onChange={(positionId) => dispatch(editorActions.edited({ type: 'fields', patch: { positionId: positionId ?? null } }))} />
    </Form.Item>
    <Form.Item label="说明">
      <Input.TextArea aria-label="说明" value={fields.description} maxLength={1000}
        onChange={(e) => dispatch(editorActions.edited({ type: 'fields', patch: { description: e.target.value }, group: 'description' }))}
        onBlur={() => dispatch(groupEnded())} />
    </Form.Item>
  </>;
});

const screenReaderInstructions = {
  draggable: '聚焦拖动手柄后，用上下方向键排序。也可以使用上移、下移和移动到阶段按钮。',
};

export const EditorFields = memo(function EditorFields() {
  const order = useSelector(stages);
  const taskCount = useSelector((state: EditorRoot) => selectContent(state)?.tasks.ids.length ?? 0);
  const writable = useSelector(selectWritable);
  const dispatch = useDispatch();
  const stageOrder = useMemo(() => order?.map((id) => 'stage:' + id) ?? [], [order]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  if (!order) return null;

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
