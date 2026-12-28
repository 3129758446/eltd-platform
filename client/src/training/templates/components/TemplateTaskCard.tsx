// 编辑阅读或实践任务，并支持任务移动到其他阶段。
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Button, Form, Input, Select, Space, Card, Typography } from 'antd';
import { useState, memo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useTemplateCourseOptionsQuery } from '../../../api/templates';
import { QueryError } from '../../../components/QueryError';
import { selectWritable, editorActions, newRead, selectContent } from '../model/template-editor-state';
import type { EditorRoot } from '../model/template-editor-state';
import { selectStageOrder, moveWithArrow } from '../model/template-order';
import type { DragData } from '../model/template-order';
import { Ordering } from './TemplateOrdering';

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
  const choices = useSelector(selectStageOrder);
  return <Select aria-label={label + '移动到阶段'} placeholder="移动到阶段" value={undefined}
    options={choices?.flatMap((id, index) => id === from ? [] : [{ value: id, label: '阶段 ' + (index + 1) }])} onChange={onChange} />;
}

// 任务改类型或跨阶段移动时保留原 ID，以便撤销重做和排序保持同一实体。
export const TaskCard = memo(function TaskCard({ id, stageId, index, count }: { id: string; stageId: string; index: number; count: number }) {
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
        onChange={(e) => saveTask({ ...task, title: e.target.value }, 'title')} onBlur={() => dispatch(editorActions.endEditGroup())} /></Form.Item>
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
          onChange={(e) => saveTask({ ...task, instructions: e.target.value }, 'instructions')} onBlur={() => dispatch(editorActions.endEditGroup())} /></Form.Item>
        <Form.Item label="验收条件"><Input.TextArea aria-label="验收条件" maxLength={5000} value={task.acceptanceCriteria}
          onChange={(e) => saveTask({ ...task, acceptanceCriteria: e.target.value }, 'criteria')} onBlur={() => dispatch(editorActions.endEditGroup())} /></Form.Item>
      </>}
    </Card>
  </div>;
});
