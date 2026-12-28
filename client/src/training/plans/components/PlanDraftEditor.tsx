// 维护培训计划草稿并预览名单，按模式提交审批或直接下发。
import { Button, Card, Form, Input, InputNumber, List, Modal, Popconfirm, Select, Space, Typography } from 'antd';
import { useContext, useEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import {
  usePlanDefinitionOptionsQuery, usePreviewSelectionMutation, usePublishTrainingPlanMutation,
  useSavePlanDraftMutation, useSubmitPlanMutation,
} from '../../../api/plans';
import type { Draft, PlanDetail } from '../../../api/plans';
import { BackButton } from '../../../app/BackButton';
import { timeLabel } from '../../../utils/date-time';
import { useIdempotencyKey } from '../../../hooks/useIdempotencyKey';
import { WorkspaceDraftContext } from '../../../app/workspace-draft';
import { draftDate, formFields } from '../model/draft-form';
import type { DraftFields } from '../model/draft-form';
import { root } from '../model/plan-display';
import { AssigneeSelect } from './AssigneeSelect';
import { CancelPlan } from './CancelPlan';
import { PlanEmployeePicker } from './PlanEmployeePicker';
import { PlanError } from './PlanError';

// 草稿保存、名单预览与提交使用同一计划修订。名单条件变更后必须重新预览。
export function DraftEditor({ initial, reload, onTransition }: {
  initial: PlanDetail & { draft: Draft }; reload: () => Promise<PlanDetail>; onTransition: (plan: PlanDetail) => void;
}) {
  const [plan, setPlan] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [loadError, setLoadError] = useState<unknown>();
  const [loading, setLoading] = useState(false);
  const [definitionKeyword, setDefinitionKeyword] = useState('');
  const [form] = Form.useForm<DraftFields>();
  const [save, saving] = useSavePlanDraftMutation();
  const [preview, previewState] = usePreviewSelectionMutation();
  const [submit, submitting] = useSubmitPlanMutation();
  const [publish, publishing] = usePublishTrainingPlanMutation();
  const keyFor = useIdempotencyKey();
  const preparingPreview = useRef(false);
  const workspace = useContext(WorkspaceDraftContext);
  const definitions = usePlanDefinitionOptionsQuery({ id: plan.id, page: 1, pageSize: 50, keyword: definitionKeyword || undefined });
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    Boolean(workspace?.isDirty() ?? dirty) && currentLocation.pathname !== nextLocation.pathname);
  const busy = saving.isLoading || previewState.isLoading || submitting.isLoading || publishing.isLoading || loading;
  const definitionOptions = definitions.currentData?.items.map(({ id, title, versionNo }) => ({ value: id, label: title + ' v' + versionNo }));
  const quick = plan.mode === 'QUICK';
  const markDirty = (value: boolean) => { setDirty(value); workspace?.setDirty(value); };
  useEffect(() => () => workspace?.setDirty(false), [workspace]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const accept = (data: PlanDetail) => {
    if (!data.draft) { onTransition(data); return; }
    setPlan({ ...data, draft: data.draft });
    form.setFieldsValue(formFields(data.draft));
    previewState.reset();
    markDirty(false);
  };
  const saveDraft = async (values: DraftFields) => {
    const { selection, name, startAt, dueAt } = values;
    const common = { name, revision: plan.revision, startAt: draftDate(startAt, plan.draft.startAt),
      dueAt: draftDate(dueAt, plan.draft.dueAt),
      selection: selection ?? null };
    const draft = quick ? { ...common, courseVersionIds: values.courseVersionIds ?? [] } : { ...common,
      templateVersionId: values.templateVersionId ?? null, approverId: values.approverId ?? null,
      mentorId: values.mentorId ?? null, reviewGraceDays: values.reviewGraceDays ?? null };
    const result = await save({ id: plan.id, draft });
    if (result.data) accept(result.data);
    return result.data;
  };
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <BackButton to={root} label="返回培训计划" />
    <Typography.Title level={3}>{plan.name} · {quick ? '快速培训' : '阶段培养'}</Typography.Title>
    <CancelPlan plan={plan} disabled={busy} dirty={dirty} onTransition={onTransition} onConflict={() => {
      if (!dirty) void reload().then(accept).catch(setLoadError);
    }} />
    <PlanError error={saving.error ?? loadError} />
    <PlanError error={previewState.error} />
    <PlanError error={submitting.error} />
    <PlanError error={publishing.error} />
    <PlanError error={definitions.error} />
    <Form<DraftFields> form={form} layout="vertical" initialValues={formFields(plan.draft)} disabled={busy}
      onValuesChange={() => { markDirty(true); previewState.reset(); submitting.reset(); publishing.reset(); }} onFinish={saveDraft}>
      <Form.Item name="name" label="计划名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      <Space wrap>
        <Form.Item name="startAt" label="开始时间（本地时间）"><Input type="datetime-local" step={60} /></Form.Item>
        <Form.Item name="dueAt" label="培训截止时间（本地时间）"><Input type="datetime-local" step={60} /></Form.Item>
      </Space>
      <Form.Item name={quick ? 'courseVersionIds' : 'templateVersionId'} label={quick ? '课程版本' : '培养模板版本'}>
        <Select mode={quick ? 'multiple' : undefined} maxCount={quick ? 10 : undefined} allowClear loading={definitions.isFetching}
          options={definitionOptions} disabled={busy || Boolean(definitions.error)}
          showSearch={{ filterOption: false, onSearch: (value) => setDefinitionKeyword(value.trim()) }} />
      </Form.Item>
      <Form.Item name="selection" label="参与员工">
        <PlanEmployeePicker planId={plan.id} revision={plan.revision} disabled={busy} />
      </Form.Item>
      {!quick && <>
        <Form.Item name="approverId" label="审批人">
          <AssigneeSelect planId={plan.id} revision={plan.revision} kind="APPROVER" label="审批人" disabled={busy} />
        </Form.Item>
        <Form.Item name="mentorId" label="默认导师">
          <AssigneeSelect planId={plan.id} revision={plan.revision} kind="MENTOR" label="默认导师" disabled={busy} />
        </Form.Item>
        <Form.Item name="reviewGraceDays" label="审核宽限天数"><InputNumber min={0} max={4294967295} precision={0} /></Form.Item>
      </>}
      <Space>
        <Button type="primary" htmlType="submit" disabled={!dirty || busy} loading={saving.isLoading}>保存草稿</Button>
        <Button disabled={busy} loading={previewState.isLoading} onClick={async () => {
          if (preparingPreview.current) return;
          preparingPreview.current = true;
          try {
            const values = await form.validateFields().catch(() => undefined);
            if (!values?.selection) {
              if (values) form.setFields([{ name: 'selection', errors: ['请选择参与员工'] }]);
              return;
            }
            submitting.reset();
            const saved = dirty ? await saveDraft(values) : plan;
            if (saved?.draft?.selection) {
              await preview({ planId: saved.id, revision: saved.revision, selection: saved.draft.selection });
            }
          } finally {
            preparingPreview.current = false;
          }
        }}>预览名单</Button>
        <Button disabled={busy} onClick={() => {
          if (dirty && !window.confirm('重新加载会放弃未保存的修改。继续吗？')) return;
          setLoading(true);
          setLoadError(undefined);
          void reload().then((data) => { accept(data); saving.reset(); }).catch(setLoadError).finally(() => setLoading(false));
        }}>加载最新草稿</Button>
      </Space>
    </Form>
    {previewState.data && <Card title={`名单预览 · ${previewState.data.count} 人`}>
      <Typography.Text>有效至 {timeLabel(previewState.data.expiresAt)}</Typography.Text>
      <List size="small" dataSource={previewState.data.sample} renderItem={(employee) => <List.Item>{employee.displayName}</List.Item>} />
      {plan.allowedCommands.includes('SUBMIT') && <Button type="primary" disabled={busy || dirty} loading={submitting.isLoading} onClick={async () => {
        if (!previewState.data) return;
        const result = await submit({ id: plan.id, revision: plan.revision, previewId: previewState.data.previewId });
        if (result.data) onTransition(result.data);
      }}>确认名单并提交审批</Button>}
      {plan.allowedCommands.includes('DIRECT_PUBLISH') && <Popconfirm title="确认名单并直接下发培训？" onConfirm={async () => {
        const selection = previewState.data;
        if (!selection) return;
        const response = await publish({ id: plan.id, revision: plan.revision, previewId: selection.previewId,
          key: keyFor(plan.revision + ':' + selection.previewId) });
        if (response.data) {
          onTransition({ ...plan, ...response.data, draft: null, allowedCommands: [], memberCount: selection.count });
          void reload().then(onTransition).catch(() => undefined);
        }
      }}><Button type="primary" disabled={busy || dirty} loading={publishing.isLoading}>确认名单并直接下发</Button></Popconfirm>}
    </Card>}
    <Modal open={blocker.state === 'blocked'} title="放弃未保存的计划修改？"
      onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()} />
  </Space>;
}
