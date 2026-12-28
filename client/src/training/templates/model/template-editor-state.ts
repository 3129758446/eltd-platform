// 管理模板编辑会话、规范化实体、撤销重做以及草稿校验。
import { createAction, createEntityAdapter, createSelector, createSlice, current } from '@reduxjs/toolkit';
import type { Draft, PayloadAction } from '@reduxjs/toolkit';
import type { TaskDefinition, TemplateFields, TemplateStage, TemplateVersion } from '../../../api/templates';

type Task = Omit<Extract<TaskDefinition, { type: 'READ' }>, 'sortOrder'> |
  Omit<Extract<TaskDefinition, { type: 'PRACTICE' }>, 'sortOrder'>;
type Stage = Omit<TemplateStage, 'tasks' | 'sortOrder'> & { taskIds: string[] };
const stageAdapter = createEntityAdapter<Stage>();
const taskAdapter = createEntityAdapter<Task>();

function toContent(version: TemplateVersion) {
  const { name, description, positionId } = version;
  return {
    fields: { name, description, positionId },
    stageOrder: version.stages.map(({ id }) => id),
    stages: stageAdapter.setAll(stageAdapter.getInitialState(), version.stages.map(({ id, title, suggestedDays, tasks }) =>
      ({ id, title, suggestedDays, taskIds: tasks.map((task) => task.id) }))),
    tasks: taskAdapter.setAll(taskAdapter.getInitialState(), version.stages.flatMap((stage) =>
      stage.tasks.map((task) => task.type === 'READ' ? { id: task.id, title: task.title, type: task.type, courseVersionId: task.courseVersionId }
        : { id: task.id, title: task.title, type: task.type, instructions: task.instructions, acceptanceCriteria: task.acceptanceCriteria }))),
  };
}

type Content = ReturnType<typeof toContent>;
type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
export type EditorSession = { key: string; ownerId: string; authGeneration: number; writable: boolean; canPublish: boolean };
type BaseVersion = Pick<TemplateVersion, 'id' | 'templateId' | 'versionNo' | 'revision' | 'status'>;
type Editing = EditorSession & {
  version: BaseVersion; present: Content; past: Content[]; future: Content[];
  editSeq: number; savedSeq: number; status: SaveStatus; publishing: boolean; reloading: boolean;
  editGroup?: string; message?: string;
};
export type EditorRoot = { templateEditor: { active: Editing | null } };

type Edit =
  | { type: 'fields'; patch: Partial<TemplateFields>; group?: string }
  | { type: 'addStage'; stage: Stage; task: Task }
  | { type: 'updateStage'; id: string; patch: Partial<Pick<Stage, 'title' | 'suggestedDays'>>; group?: string }
  | { type: 'removeStage'; id: string }
  | { type: 'moveStage'; id: string; index: number }
  | { type: 'addTask'; stageId: string; task: Task }
  | { type: 'updateTask'; task: Task; group?: string }
  | { type: 'removeTask'; stageId: string; id: string }
  | { type: 'moveTask'; stageId: string; id: string; targetId: string; index?: number };

export const newRead = (id: string = crypto.randomUUID(), title = ''): Task => ({ id, title, type: 'READ', courseVersionId: '' });
const isIndex = (index: number, length: number) => Number.isInteger(index) && index >= 0 && index < length;

function applyEdit(content: Draft<Content>, edit: Edit) {
  switch (edit.type) {
    case 'fields':
      Object.assign(content.fields, edit.patch);
      break;
    case 'addStage':
      if (content.stageOrder.length >= 10 || content.tasks.ids.length >= 100 ||
          content.stages.entities[edit.stage.id] || content.tasks.entities[edit.task.id]) return false;
      stageAdapter.addOne(content.stages, { ...edit.stage, taskIds: [edit.task.id] });
      taskAdapter.addOne(content.tasks, edit.task);
      content.stageOrder.push(edit.stage.id);
      break;
    case 'updateStage':
      if (!content.stages.entities[edit.id]) return false;
      stageAdapter.updateOne(content.stages, { id: edit.id, changes: edit.patch });
      break;
    case 'removeStage': {
      const stage = content.stages.entities[edit.id];
      if (!stage) return false;
      taskAdapter.removeMany(content.tasks, stage.taskIds);
      stageAdapter.removeOne(content.stages, edit.id);
      content.stageOrder.splice(content.stageOrder.indexOf(edit.id), 1);
      break;
    }
    case 'moveStage': {
      const from = content.stageOrder.indexOf(edit.id);
      if (from === -1 || from === edit.index || !isIndex(edit.index, content.stageOrder.length)) return false;
      content.stageOrder.splice(from, 1);
      content.stageOrder.splice(edit.index, 0, edit.id);
      break;
    }
    case 'addTask': {
      const stage = content.stages.entities[edit.stageId];
      if (!stage || content.tasks.ids.length >= 100 || content.tasks.entities[edit.task.id]) return false;
      taskAdapter.addOne(content.tasks, edit.task);
      stage.taskIds.push(edit.task.id);
      break;
    }
    case 'updateTask':
      if (!content.tasks.entities[edit.task.id]) return false;
      // 替换整个实体，切换类型后不会残留原类型字段。
      taskAdapter.setOne(content.tasks, edit.task);
      break;
    case 'removeTask': {
      const ids = content.stages.entities[edit.stageId]?.taskIds;
      const from = ids?.indexOf(edit.id) ?? -1;
      if (!ids || from === -1) return false;
      ids.splice(from, 1);
      taskAdapter.removeOne(content.tasks, edit.id);
      break;
    }
    case 'moveTask': {
      const source = content.stages.entities[edit.stageId]?.taskIds;
      const target = content.stages.entities[edit.targetId]?.taskIds;
      const from = source?.indexOf(edit.id) ?? -1;
      const sameStage = edit.stageId === edit.targetId;
      if (!source || !target || from === -1) return false;
      const index = edit.index ?? target.length - Number(sameStage);
      if (!isIndex(index, target.length + Number(!sameStage)) ||
          (sameStage ? from === index : target.includes(edit.id))) return false;
      source.splice(from, 1);
      target.splice(index, 0, edit.id);
      break;
    }
  }
  return true;
}

function editable(active: Editing | null): active is Editing {
  return Boolean(active?.writable && active.version.status === 'DRAFT' && !active.publishing && !active.reloading);
}

function markEdited(active: Draft<Editing>) {
  active.editSeq += 1;
  if (active.status === 'idle' || active.status === 'saved') active.status = 'dirty';
}

function versionMeta({ id, templateId, versionNo, revision, status }: TemplateVersion): BaseVersion {
  return { id, templateId, versionNo, revision, status };
}

const slice = createSlice({
  name: 'templateEditor',
  initialState: { active: null } as EditorRoot['templateEditor'],
  reducers: {
    opened(state, { payload }: PayloadAction<EditorSession & { version: TemplateVersion }>) {
      const { version, ...session } = payload;
      state.active = { ...session, version: versionMeta(version), present: toContent(version), past: [], future: [],
        editSeq: 0, savedSeq: 0, status: 'idle', publishing: false, reloading: false };
    },
    closed(state, { payload }: PayloadAction<string>) {
      if (state.active?.key === payload) state.active = null;
    },
    permissionsChanged(state, { payload }: PayloadAction<Pick<EditorSession, 'key' | 'writable' | 'canPublish'>>) {
      if (state.active?.key !== payload.key) return;
      state.active.writable = payload.writable;
      state.active.canPublish = payload.canPublish;
    },
    edited(state, { payload }: PayloadAction<Edit>) {
      const active = state.active;
      if (!editable(active)) return;
      // 历史只保存不可变内容，revision 与保存状态始终属于当前会话。
      const previous = current(active.present);
      if (!applyEdit(active.present, payload)) return;
      const group = 'group' in payload ? payload.group : undefined;
      if (!group || active.editGroup !== group || !active.past.length) {
        if (active.past.length === 30) active.past.shift();
        active.past.push(previous);
      }
      active.editGroup = group;
      active.future = [];
      markEdited(active);
    },
    endEditGroup(state) {
      if (state.active) state.active.editGroup = undefined;
    },
    undo(state) {
      const active = state.active;
      if (!editable(active) || !active.past.length) return;
      active.future.push(current(active.present));
      active.present = active.past.pop()!;
      active.editGroup = undefined;
      markEdited(active);
    },
    redo(state) {
      const active = state.active;
      if (!editable(active) || !active.future.length) return;
      active.past.push(current(active.present));
      active.present = active.future.pop()!;
      active.editGroup = undefined;
      markEdited(active);
    },
    saving(state, { payload }: PayloadAction<string>) {
      if (state.active?.key === payload) {
        state.active.status = 'saving';
        state.active.message = undefined;
      }
    },
    saved(state, { payload }: PayloadAction<{ key: string; seq: number; version: TemplateVersion }>) {
      const active = state.active;
      if (active?.key !== payload.key) return;
      // 延迟到达的响应只确认发送时的 editSeq，编辑内容可以继续领先。
      active.version = versionMeta(payload.version);
      active.savedSeq = payload.seq;
      active.status = active.editSeq === payload.seq ? 'saved' : 'dirty';
      if (payload.version.status === 'PUBLISHED') active.publishing = false;
      active.message = undefined;
    },
    failed(state, { payload }: PayloadAction<{ key: string; conflict: boolean; message: string }>) {
      const active = state.active;
      if (active?.key !== payload.key) return;
      active.status = payload.conflict ? 'conflict' : 'error';
      active.message = payload.message;
      active.publishing = false;
      active.reloading = false;
    },
    publishing(state, { payload }: PayloadAction<string>) {
      if (state.active?.key === payload) state.active.publishing = true;
    },
    reloading(state, { payload }: PayloadAction<string>) {
      if (state.active?.key === payload) state.active.reloading = true;
    },
  },
});

export const editorActions = {
  ...slice.actions,
  saveRequested: createAction<string>('templateEditor/saveRequested'),
  publishRequested: createAction<string>('templateEditor/publishRequested'),
  reloadRequested: createAction<string>('templateEditor/reloadRequested'),
};
export const templateEditorReducer = slice.reducer;
export const selectEditor = (root: EditorRoot) => root.templateEditor.active;
export const selectContent = (root: EditorRoot) => selectEditor(root)?.present;
export const selectWritable = (root: EditorRoot) => editable(selectEditor(root));

// 将实体和索引顺序转回 API 草稿，保留稳定 ID 并重新计算连续排序号。
export function toDraft(content: Content, revision: number) {
  return {
    revision, ...content.fields, name: content.fields.name.trim(),
    stages: content.stageOrder.map((id, index) => {
      const stage = content.stages.entities[id];
      return { id, title: stage.title.trim(), suggestedDays: stage.suggestedDays, sortOrder: index + 1,
        tasks: stage.taskIds.map((taskId, taskIndex) => {
          const task = content.tasks.entities[taskId];
          const base = { id: taskId, title: task.title.trim(), sortOrder: taskIndex + 1 };
          return task.type === 'READ' ? { ...base, type: task.type, courseVersionId: task.courseVersionId } :
            { ...base, type: task.type, instructions: task.instructions.trim(), acceptanceCriteria: task.acceptanceCriteria.trim() };
        }) };
    }),
  };
}

export const canonicalVersion = (version: TemplateVersion, revision: number) => toDraft(toContent(version), revision);

export function validateDraft(draft: ReturnType<typeof toDraft>, forPublish = false) {
  const errors: { id: string; message: string }[] = [];
  if (!draft.name) errors.push({ id: 'template-name', message: '填写模板名称' });
  if (forPublish && !draft.stages.length) errors.push({ id: 'template-stages', message: '至少添加一个阶段' });
  draft.stages.forEach((stage, index) => {
    const label = '阶段 ' + (index + 1);
    if (!stage.title || !stage.tasks.length) errors.push({ id: 'stage-' + stage.id, message: label + '需要标题和至少一个任务' });
    stage.tasks.forEach((task, taskIndex) => {
      const labelTask = label + ' · 任务 ' + (taskIndex + 1);
      if (!task.title) errors.push({ id: 'task-' + task.id, message: labelTask + '需要标题' });
      if (task.type === 'READ' ? !task.courseVersionId : !task.instructions || !task.acceptanceCriteria) {
        errors.push({ id: 'task-' + task.id, message: labelTask + (task.type === 'READ' ? '需要选择课程版本' : '需要填写实践说明和验收条件') });
      }
    });
  });
  return errors;
}

export const selectDraft = createSelector([selectContent], (content) => content ? toDraft(content, 0) : undefined);
