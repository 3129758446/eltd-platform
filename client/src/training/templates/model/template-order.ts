// 维护模板排序数据、投放目标判定、方向键处理与阶段列表选择。
import { pointerWithin } from '@dnd-kit/core';
import type { CollisionDetection } from '@dnd-kit/core';
import type { KeyboardEvent } from 'react';
import { selectContent } from './template-editor-state';
import type { EditorRoot } from './template-editor-state';

export type DragData = { kind: 'stage' | 'task'; id: string; stageId: string; index: number; count: number };

export const selectStageOrder = (root: EditorRoot) => selectContent(root)?.stageOrder;

// 阶段卡片包含任务卡片。拖动任务时优先命中任务，再匹配阶段。
export const collisions: CollisionDetection = (args) => {
  const kind = args.active.data.current?.kind;
  const taskTargets = args.droppableContainers.filter(({ data }) => data.current?.kind === 'task');
  const stageTargets = args.droppableContainers.filter(({ data }) => data.current?.kind === 'stage');
  if (kind === 'stage') return pointerWithin({ ...args, droppableContainers: stageTargets });
  const hits = pointerWithin({ ...args, droppableContainers: taskTargets });
  return hits.length ? hits : pointerWithin({ ...args, droppableContainers: stageTargets });
};

// 方向键直接按逻辑索引移动，结果不受卡片高度和滚动位置影响。
export function moveWithArrow(event: KeyboardEvent, index: number, onMove: (target: number) => void) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  onMove(index + (event.key === 'ArrowUp' ? -1 : 1));
}
