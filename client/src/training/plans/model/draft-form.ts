// 在培训计划草稿与本地时间表单之间转换字段。
import type { Draft, PlanSelection } from '../../../api/plans';

export type DraftFields = {
  name: string; startAt?: string; dueAt?: string; selection: PlanSelection | null;
  courseVersionIds?: string[]; templateVersionId?: string; approverId?: string; mentorId?: string; reviewGraceDays?: number;
};

export function inputDate(value: string | null) {
  if (!value) return undefined;
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString();
  return local.slice(0, 16);
}

// 分钟输入未变时保留服务端原始时间，避免编辑其他字段缩短培训窗口。
export function draftDate(value: string | undefined, current: string | null) {
  if (!value) return null;
  // 历史草稿可能保存了秒数。修改其他字段时保留原有的截止时刻。
  return value === inputDate(current) ? current : new Date(value).toISOString();
}

export function formFields(draft: Draft): DraftFields {
  const { name, startAt, dueAt, selection } = draft;
  const common = { name, startAt: inputDate(startAt), dueAt: inputDate(dueAt), selection };
  if ('courseVersionIds' in draft) return { ...common, courseVersionIds: draft.courseVersionIds };
  return { ...common, templateVersionId: draft.templateVersionId ?? undefined, approverId: draft.approverId ?? undefined,
    mentorId: draft.mentorId ?? undefined, reviewGraceDays: draft.reviewGraceDays ?? undefined };
}
