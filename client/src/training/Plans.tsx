import { BackButton } from '../app/BackButton';
import { timeLabel } from '../date-time';
import { Alert, Button, Card, Form, Input, InputNumber, List, Modal, Pagination, Popconfirm, Select, Space, Spin, Table, Typography } from 'antd';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../api';
import { useCloseTrainingPlanMutation } from '../api/learning';
import {
  useCreatePlanMutation, useDecidePlanMutation, useLazyPlanQuery, usePlanApprovalsQuery, usePlanAssigneeOptionsQuery, usePlanDefinitionOptionsQuery,
  usePlanMembersQuery, usePlanOwnerOptionsQuery, usePlansQuery, usePlanTransferCandidatesQuery, usePreviewSelectionMutation, usePublishJobQuery, usePublishJobState,
  usePublishTrainingPlanMutation, useQuickCourseOptionsQuery, useRetryPublishJobMutation, useSavePlanDraftMutation, useSubmitPlanMutation,
  useTransferPlanOwnerMutation, useCancelTrainingPlanMutation,
} from '../api/plans';
import type { Draft, PlanDetail, PlanMode, PlanSelection } from '../api/plans';
import { WorkspaceDraftContext } from '../workspace-draft';
import { PlanEmployeePicker } from './PlanEmployeePicker';
import { PlanScopeFilters } from './PlanScopeFilters';
import { usePlanListLocation } from './plan-list-location';
import { failureLabels, jobStatuses } from './publish-job-labels';

const root = '/admin/plans';
const modes: { value: PlanMode; label: string }[] = [
  { value: 'PHASED', label: '阶段培养' }, { value: 'QUICK', label: '快速培训' },
];
const statuses: Record<string, string> = { DRAFT: '草稿', PENDING: '待审批', APPROVED: '已批准',
  PUBLISHING: '下发中', ACTIVE: '已激活', PUBLISH_FAILED: '下发失败', CLOSED: '已关闭', CANCELLED: '已取消' };
const actions = { SUBMIT: '提交审批', APPROVE: '通过', REJECT: '驳回', WITHDRAW: '撤回' };

function useCommandKey() {
  const request = useRef<{ inputs: string; key: string } | undefined>(undefined);
  return (inputs: string) => {
    if (request.current?.inputs !== inputs) request.current = { inputs, key: crypto.randomUUID() };
    return request.current.key;
  };
}

function PlanError({ error }: { error: unknown }) {
  if (!error) return null;
  const title = typeof error === 'object' && 'message' in error ? String(error.message) : '请求失败';
  return <Alert type="error" showIcon title={title} />;
}

function PlanList({ canApprove, canTransfer, canDirectPublish }: {
  canApprove: boolean; canTransfer: boolean; canDirectPublish: boolean;
}) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<PlanMode>();
  const [keyword, setKeyword] = useState('');
  const result = usePlansQuery({ page, mode, keyword: keyword || undefined }, { refetchOnMountOrArgChange: true });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <Input.Search aria-label="搜索计划名称" placeholder="计划名称" onSearch={(value) => { setKeyword(value.trim()); setPage(1); }} />
      <Select aria-label="培训模式" placeholder="筛选模式" options={modes} allowClear onChange={(value) => { setMode(value); setPage(1); }} />
      <Button type="primary" onClick={() => { void navigate(root + '/new'); }}>新建计划</Button>
      {canDirectPublish && <Button onClick={() => { void navigate(root + '/new/quick'); }}>新建快速培训</Button>}
      {canApprove && <Link to={root + '/approvals'}>计划审批</Link>}
      {canTransfer && <Link to={root + '/transfers'}>待接管计划</Link>}
    </Space>
    <PlanError error={result.error} />
    <Table rowKey="id" dataSource={result.error ? [] : result.currentData?.items} loading={result.isFetching} pagination={false}
      locale={!keyword && !mode && !result.error && !result.isFetching && result.currentData?.total === 0
        ? { emptyText: <Link to={root + '/new'}>还没有培训计划，创建第一条计划</Link> } : undefined}
      columns={[
        { title: '计划名称', render: (_, plan) => <Link to={root + '/' + plan.id}>{plan.name}</Link> },
        { title: '模式', render: (_, plan) => modes.find(({ value }) => value === plan.mode)?.label },
        { title: '状态', render: (_, plan) => statuses[plan.status] ?? plan.status },
      ]} />
    <Pagination current={page} total={result.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}

function CreatePlan() {
  const [create, result] = useCreatePlanMutation();
  const navigate = useNavigate();
  return <Space orientation="vertical">
    <BackButton to={root} label="返回培训计划" />
    <Card title="新建培训计划">
      <PlanError error={result.error} />
      <Form<{ name: string; mode: PlanMode }> layout="vertical" initialValues={{ mode: 'PHASED' }} disabled={result.isLoading}
        onFinish={async (values) => {
          const response = await create(values);
          if (response.data) navigate(root + '/' + response.data.id, { replace: true });
        }}>
        <Form.Item name="name" label="计划名称" rules={[{ required: true, whitespace: true }]}><Input aria-label="计划名称" maxLength={120} /></Form.Item>
        <Form.Item name="mode" label="培训模式" rules={[{ required: true }]}><Select options={modes} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={result.isLoading}>创建草稿</Button>
      </Form>
    </Card>
  </Space>;
}

type DraftFields = {
  name: string; startAt?: string; dueAt?: string; selection: PlanSelection | null;
  courseVersionIds?: string[]; templateVersionId?: string; approverId?: string; mentorId?: string; reviewGraceDays?: number;
};

function inputDate(value: string | null) {
  if (!value) return undefined;
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString();
  return local.slice(0, 16);
}

function draftDate(value: string | undefined, current: string | null) {
  if (!value) return null;
  // 历史草稿可能保存了秒数。修改其他字段时保留原有的截止时刻。
  return value === inputDate(current) ? current : new Date(value).toISOString();
}

type QuickFields = { name: string; startAt: string; dueAt: string; courseVersionIds: string[]; selection: PlanSelection };

function QuickCreatePlan() {
  const navigate = useNavigate();
  const workspace = useContext(WorkspaceDraftContext);
  const dirty = useRef(false);
  const sending = useRef(false);
  const [dates] = useState(() => {
    const now = new Date();
    const due = new Date(now);
    due.setDate(due.getDate() + 7);
    return { startAt: inputDate(now.toISOString()), dueAt: inputDate(due.toISOString()) };
  });
  const [draft, setDraft] = useState<PlanDetail>();
  const [keyword, setKeyword] = useState('');
  const [review, setReview] = useState(false);
  const [create, creating] = useCreatePlanMutation();
  const [save, saving] = useSavePlanDraftMutation();
  const [preview, previewing] = usePreviewSelectionMutation();
  const [publish, publishing] = usePublishTrainingPlanMutation();
  const courses = useQuickCourseOptionsQuery({ page: 1, pageSize: 50, keyword: keyword || undefined });
  const keyFor = useCommandKey();
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty.current && currentLocation.pathname !== nextLocation.pathname);
  const busy = creating.isLoading || saving.isLoading || previewing.isLoading || publishing.isLoading;
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty.current) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      workspace?.setDirty(false);
    };
  }, [workspace]);

  const prepare = async (values: QuickFields) => {
    if (sending.current) return;
    sending.current = true;
    try {
      // 首次预览才创建草稿。同一页面重试时继续使用已创建的计划及其最新修订。
      const current = draft ?? (await create({ mode: 'QUICK', name: values.name })).data;
      if (!current) return;
      setDraft(current);
      const { selection, name, courseVersionIds } = values;
      const result = await save({ id: current.id, draft: {
        revision: current.revision, name, courseVersionIds, selection,
        startAt: new Date(values.startAt).toISOString(), dueAt: new Date(values.dueAt).toISOString(),
      } });
      if (!result.data) return;
      setDraft(result.data);
      dirty.current = false;
      workspace?.setDirty(false);
      const selected = await preview({ planId: current.id, revision: result.data.revision, selection });
      if (selected.data) setReview(true);
    } finally {
      sending.current = false;
    }
  };
  const selection = previewing.data;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <BackButton to={root} label="返回培训计划" />
    <Typography.Title level={3}>新建快速培训</Typography.Title>
    <PlanError error={creating.error ?? saving.error ?? previewing.error} />
    <PlanError error={courses.error} />
    <Form<QuickFields> layout="vertical" initialValues={dates} disabled={busy || review} onFinish={prepare}
      onValuesChange={() => {
        dirty.current = true;
        workspace?.setDirty(true);
        previewing.reset();
      }}>
      <Form.Item name="name" label="计划名称" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      <Space wrap>
        <Form.Item name="startAt" label="开始时间（本地时间）" rules={[{ required: true }]}>
          <Input type="datetime-local" step={60} />
        </Form.Item>
        <Form.Item name="dueAt" label="培训截止时间（本地时间）" dependencies={['startAt']}
          rules={[{ required: true }, ({ getFieldValue }) => ({
            validator: (_, value) => !value || (Date.parse(value) > Date.parse(getFieldValue('startAt')) && Date.parse(value) > Date.now())
              ? Promise.resolve() : Promise.reject(new Error('截止时间须晚于开始时间和当前时间')),
          })]}><Input type="datetime-local" step={60} /></Form.Item>
      </Space>
      <Form.Item name="courseVersionIds" label="课程版本" rules={[{ type: 'array', required: true, min: 1, max: 10 }]}>
        <Select mode="multiple" maxCount={10} loading={courses.isFetching} placeholder="搜索并选择已发布课程"
          options={courses.error ? [] : courses.currentData?.items.map(({ id, title, versionNo }) => ({ value: id, label: title + ' v' + versionNo }))}
          showSearch={{ filterOption: false, onSearch: (value) => setKeyword(value.trim()) }} />
      </Form.Item>
      <Form.Item name="selection" label="参与员工" rules={[{ required: true, message: '请选择参与员工' }]}>
        <PlanEmployeePicker planId={draft?.id} revision={draft?.revision} disabled={busy || review} />
      </Form.Item>
      <Space wrap>
        <Button type="primary" htmlType="submit" loading={busy}>预览并下发</Button>
        {draft && <Link to={root + '/' + draft.id}>打开草稿</Link>}
      </Space>
    </Form>
    <Modal title={selection ? `确认下发 · ${selection.count} 人` : '确认下发'} open={review}
      okText="确认下发" cancelText="返回修改" confirmLoading={publishing.isLoading}
      onCancel={() => { if (!sending.current) { setReview(false); publishing.reset(); } }}
      onOk={async () => {
        if (!draft || !selection || sending.current) return;
        sending.current = true;
        try {
          const response = await publish({ id: draft.id, revision: draft.revision, previewId: selection.previewId,
            key: keyFor(draft.revision + ':' + selection.previewId) });
          if (response.data) navigate(root + '/' + draft.id, { replace: true });
        } finally {
          sending.current = false;
        }
      }}>
      <PlanError error={publishing.error} />
      {selection && <>
        <Typography.Text>名单有效至 {timeLabel(selection.expiresAt)}</Typography.Text>
        <List size="small" dataSource={selection.sample} renderItem={(employee) => <List.Item>{employee.displayName}</List.Item>} />
        {selection.count > selection.sample.length && <Typography.Text type="secondary">
          此处列出前 {selection.sample.length} 人，下发以本次预览确认的名单为准。
        </Typography.Text>}
      </>}
    </Modal>
    <Modal open={blocker.state === 'blocked'} title="放弃未保存的计划修改？"
      onOk={() => blocker.proceed?.()} onCancel={() => blocker.reset?.()} />
  </Space>;
}

function formFields(draft: Draft): DraftFields {
  const { name, startAt, dueAt, selection } = draft;
  const common = { name, startAt: inputDate(startAt), dueAt: inputDate(dueAt), selection };
  if ('courseVersionIds' in draft) return { ...common, courseVersionIds: draft.courseVersionIds };
  return { ...common, templateVersionId: draft.templateVersionId ?? undefined, approverId: draft.approverId ?? undefined,
    mentorId: draft.mentorId ?? undefined, reviewGraceDays: draft.reviewGraceDays ?? undefined };
}

function AssigneeSelect({ id, planId, revision, kind, label, disabled, value, onChange }: {
  id?: string; planId: string; revision: number; kind: 'APPROVER' | 'MENTOR'; label: string; disabled: boolean;
  value?: string; onChange?: (value?: string) => void;
}) {
  const [keyword, setKeyword] = useState('');
  const query = usePlanAssigneeOptionsQuery({ id: planId, revision, kind, keyword: keyword || undefined, page: 1, pageSize: 50 });
  return <>
    <Select id={id} aria-label={label} allowClear loading={query.isFetching} disabled={disabled || Boolean(query.error)}
      value={value} onChange={onChange} options={query.error ? [] : query.currentData?.items.map(({ id: userId, displayName }) => ({ value: userId, label: displayName }))}
      showSearch={{ filterOption: false, onSearch: (text) => setKeyword(text.trim()) }} placeholder="按姓名或账号搜索" />
    <PlanError error={query.error} />
  </>;
}

function CancelPlan({ plan, disabled, dirty, onTransition, onConflict }: {
  plan: PlanDetail; disabled: boolean; dirty?: boolean; onTransition: (plan: PlanDetail) => void; onConflict: () => void;
}) {
  const [revision, setRevision] = useState<number>();
  const [reason, setReason] = useState('');
  const [cancel, state] = useCancelTrainingPlanMutation();
  const close = () => { setRevision(undefined); setReason(''); state.reset(); };
  const conflict = state.error && 'status' in state.error && state.error.status === 409;
  const allowed = plan.allowedCommands.includes('CANCEL');
  return <>
    {allowed && <Button danger disabled={disabled} onClick={() => setRevision(plan.revision)}>取消培训计划</Button>}
    <Modal title="取消培训计划" open={revision !== undefined} okText="确认取消计划" cancelText="返回"
      confirmLoading={state.isLoading} okButtonProps={{ danger: true, disabled: !reason.trim() || !allowed || conflict || revision !== plan.revision }}
      onCancel={() => { if (!state.isLoading) close(); }} onOk={async () => {
        if (revision === undefined || revision !== plan.revision || conflict || !reason.trim()) return;
        const result = await cancel({ id: plan.id, revision, reason });
        if (result.data) { close(); onTransition(result.data); }
        else if ('status' in result.error && result.error.status === 409) onConflict();
      }}>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Typography.Text>取消后无法重新开启。{dirty && '未保存的修改会被放弃。'}</Typography.Text>
        <Input.TextArea aria-label="取消原因" placeholder="填写取消原因" maxLength={500} value={reason}
          disabled={state.isLoading} onChange={(event) => setReason(event.target.value)} />
        <PlanError error={state.error} />
      </Space>
    </Modal>
  </>;
}

// 提交审批或直接下发前，先保存草稿并让用户确认与当前 revision 绑定的名单预览。
function DraftEditor({ initial, reload, onTransition }: {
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
  const keyFor = useCommandKey();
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

function ApprovalList({ canCreate, canTransfer }: { canCreate: boolean; canTransfer: boolean }) {
  const { params, page, setPage, setFilter } = usePlanListLocation();
  const group = params.get('group') === 'HISTORY' ? 'HISTORY' : 'PENDING';
  const keyword = params.get('keyword') || undefined;
  const planId = params.get('planId') || undefined;
  const result = usePlanApprovalsQuery({ page, group, keyword, planId,
    deptId: params.get('deptId') || undefined },
    { refetchOnMountOrArgChange: true, pollingInterval: group === 'PENDING' ? 15_000 : 0 });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      {canCreate && <BackButton to={root} label="返回我的培训计划" />}
      {canTransfer && <Link to={root + '/transfers'}>待接管计划</Link>}
      <Select aria-label="审批范围" value={group} options={[{ value: 'PENDING', label: '待审批' }, { value: 'HISTORY', label: '审批历史' }]}
        onChange={(value) => setFilter('group', value)} />
      <Input.Search key={keyword} defaultValue={keyword} aria-label="搜索审批计划" placeholder="按计划名称搜索" maxLength={100}
        onSearch={(value) => setFilter('keyword', value.trim())} />
    </Space>
    <PlanScopeFilters planName={result.error ? undefined : result.currentData?.items.find(({ id }) => id === planId)?.name} />
    <PlanError error={result.error} />
    <Table rowKey="id" pagination={false} loading={result.isFetching} dataSource={result.error ? [] : result.currentData?.items}
      columns={[
        { title: '计划', render: (_, plan) => plan.status === 'DRAFT' ? plan.name : <Link to={root + '/' + plan.id}>{plan.name}</Link> },
        { title: '当前状态', render: (_, plan) => statuses[plan.status] ?? plan.status },
        { title: '培训截止时间', render: (_, plan) => timeLabel(plan.dueAt) },
      ]} />
    <Pagination current={page} total={result.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    {page > 1 && !result.error && result.currentData && !result.isFetching && !result.currentData.items.length &&
      <Button onClick={() => setPage(1)}>返回第一页</Button>}
  </Space>;
}

function TransferList({ canCreate, canApprove }: { canCreate: boolean; canApprove: boolean }) {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const result = usePlanTransferCandidatesQuery({ page, keyword: keyword || undefined }, { refetchOnMountOrArgChange: true });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      {canCreate && <BackButton to={root} label="返回我的培训计划" />}
      {canApprove && <Link to={root + '/approvals'}>计划审批</Link>}
      <Input.Search aria-label="搜索待接管计划" placeholder="按计划名称搜索" maxLength={100}
        onSearch={(value) => { setKeyword(value.trim()); setPage(1); }} />
      <Button onClick={() => { void result.refetch(); }} loading={result.isFetching}>刷新待接管计划</Button>
    </Space>
    <PlanError error={result.error} />
    <Table rowKey="id" pagination={false} loading={result.isFetching} dataSource={result.error ? [] : result.currentData?.items}
      columns={[
        { title: '计划名称', render: (_, plan) => <Link to={root + '/' + plan.id}>{plan.name}</Link> },
        { title: '状态', render: (_, plan) => statuses[plan.status] ?? plan.status },
      ]} />
    <Pagination current={page} total={result.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}

function TransferOwner({ plan, actorId, onTransition, reload }: {
  plan: PlanDetail; actorId?: string; onTransition: (value: PlanDetail) => void; reload: () => Promise<PlanDetail>;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [reason, setReason] = useState('');
  const [candidate, setCandidate] = useState<{ id: string; displayName: string }>();
  const [transfer, state] = useTransferPlanOwnerMutation();
  const options = usePlanOwnerOptionsQuery({ id: plan.id, revision: plan.revision, page, keyword: keyword || undefined },
    { skip: !open, refetchOnMountOrArgChange: true });
  const navigate = useNavigate();
  const close = () => { setOpen(false); setCandidate(undefined); setReason(''); setPage(1); setKeyword(''); state.reset(); };
  return <>
    <Button onClick={() => setOpen(true)}>接管计划</Button>
    <Modal title="接管培训计划" open={open} onCancel={() => { if (!state.isLoading) close(); }}
      okText="确认接管" confirmLoading={state.isLoading}
      okButtonProps={{ disabled: !candidate || !reason.trim() || Boolean(options.error) || options.isFetching }}
      onOk={async () => {
        if (!candidate || !reason.trim()) return;
        const result = await transfer({ id: plan.id, revision: plan.revision, newOwnerId: candidate.id, reason });
        if (result.data) {
          close();
          if (result.data.ownerId === actorId) onTransition(result.data);
          else navigate(root + '/transfers', { replace: true });
        } else if ('status' in result.error && result.error.status === 409) {
          await reload().then(onTransition).catch(() => undefined);
        }
      }}>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <PlanError error={options.error ?? state.error} />
        <Input.Search aria-label="搜索新负责人" placeholder="按姓名或账号搜索" maxLength={100}
          onSearch={(text) => { setKeyword(text.trim()); setPage(1); }} />
        {candidate && <Typography.Text>已选新负责人 {candidate.displayName}</Typography.Text>}
        {!options.isFetching && !options.error && options.currentData?.total === 0 && !keyword && <Alert type="warning"
          title="当前没有覆盖全部目标且职责符合要求的账号，请由管理员核对角色与部门授权。" />}
        <Table rowKey="id" size="small" pagination={false} loading={options.isFetching}
          dataSource={options.error ? [] : options.currentData?.items}
          columns={[{ title: '新负责人', dataIndex: 'displayName' }]}
          rowSelection={{ type: 'radio', selectedRowKeys: candidate ? [candidate.id] : [],
            onSelect: (value) => setCandidate(value), getCheckboxProps: () => ({ disabled: state.isLoading || options.isFetching }) }} />
        <Pagination current={page} total={options.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
        <Input.TextArea aria-label="接管原因" placeholder="填写接管原因" maxLength={500} disabled={state.isLoading}
          value={reason} onChange={(event) => setReason(event.target.value)} />
      </Space>
    </Modal>
  </>;
}

function PublishProgress({ id, onStatus }: { id: string; onStatus: (status: string) => void }) {
  const cached = usePublishJobState(id).data?.status;
  const terminal = cached === 'FAILED' || cached === 'SUCCEEDED';
  const query = usePublishJobQuery(id, { pollingInterval: terminal ? 0 : 1000, refetchOnMountOrArgChange: true });
  const [retry, retryState] = useRetryPublishJobMutation();
  const keyFor = useCommandKey();
  const job = query.error ? undefined : query.currentData;
  const status = job?.status;
  useEffect(() => {
    if (!status) return;
    onStatus(status);
  }, [onStatus, status]);
  return <Card title="下发进度" loading={query.isLoading}>
    <Space orientation="vertical">
      {job && <Link to={'/admin/jobs/' + id}>查看作业详情</Link>}
      <PlanError error={query.error ?? retryState.error} />
      <Button disabled={query.isFetching || retryState.isLoading} onClick={() => { void query.refetch(); }}>刷新下发进度</Button>
      {job && <>
        <Typography.Text>{jobStatuses[job.status] ?? job.status} · {job.successCount} / {job.expectedCount ?? '—'} 人</Typography.Text>
        {job.failureReason && <Alert showIcon type="error" title={failureLabels[job.failureReason] ?? job.failureReason} />}
        {job.allowedCommands.includes('RETRY') && <Button loading={retryState.isLoading} disabled={query.isFetching} onClick={async () => {
          const result = await retry({ id, expectedAttempt: job.attempt, key: keyFor(String(job.attempt)) });
          if (result.data) onStatus(result.data.status);
        }}>重试下发</Button>}
      </>}
    </Space>
  </Card>;
}

function FrozenPlan({ plan, onTransition, canApprove, reload }: {
  plan: PlanDetail; onTransition: (value: PlanDetail) => void; canApprove: boolean; reload: () => Promise<PlanDetail>;
}) {
  const [selection, setSelection] = useState<'approve' | 'reject' | 'withdraw'>();
  const [reason, setReason] = useState('');
  const [memberPage, setMemberPage] = useState(1);
  const [refreshError, setRefreshError] = useState<unknown>();
  const [decide, state] = useDecidePlanMutation();
  const [closeTraining, closing] = useCloseTrainingPlanMutation();
  const [publish, publishing] = usePublishTrainingPlanMutation();
  const keyFor = useCommandKey();
  const actor = useGetCurrentUserQuery().data;
  const actorId = actor?.id;
  const owner = actorId === plan.ownerId;
  const canTransfer = plan.allowedCommands.includes('TRANSFER_OWNER');
  const canReadMembers = owner || canApprove && actorId === plan.approverId;
  const members = usePlanMembersQuery({ id: plan.id, page: memberPage }, { skip: !plan.memberCount || !canReadMembers });
  const reasonNeeded = selection === 'reject' || selection === 'withdraw';
  const close = () => { setSelection(undefined); setReason(''); state.reset(); };
  const refresh = useCallback(() => {
    void reload().then((value) => { setRefreshError(undefined); onTransition(value); }).catch(setRefreshError);
  }, [onTransition, reload]);
  const syncJobStatus = useCallback((status: string) => {
    if (plan.status === 'CANCELLED') return;
    const mapped = status === 'SUCCEEDED' ? 'ACTIVE' : status === 'FAILED' ? 'PUBLISH_FAILED' : 'PUBLISHING';
    if (mapped !== plan.status) refresh();
  }, [plan.status, refresh]);
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space>
      <BackButton to={canTransfer ? root + '/transfers' : owner || !canApprove ? root : root + '/approvals'} label="返回列表" />
      <Button onClick={refresh} disabled={publishing.isLoading || state.isLoading}>刷新计划</Button>
      {canTransfer && <TransferOwner plan={plan} actorId={actorId} onTransition={onTransition} reload={reload} />}
      <CancelPlan plan={plan} disabled={publishing.isLoading || state.isLoading} onTransition={onTransition} onConflict={refresh} />
      {plan.status === 'ACTIVE' && actor?.permissionCodes.includes('training:plan:reassign-mentor') &&
        <Link to={'/admin/mentor-assignments?planId=' + plan.id}>替换成员导师</Link>}
    </Space>
    <Typography.Title level={3}>{plan.name} · {statuses[plan.status] ?? plan.status}</Typography.Title>
    <PlanError error={refreshError} />
    <Card title="计划摘要">
      <Space orientation="vertical">
        <Typography.Text>冻结成员 {plan.memberCount} 人</Typography.Text>
        {plan.expectedTaskCount != null && <Typography.Text>预计任务总数 {plan.expectedTaskCount} 项</Typography.Text>}
        <Typography.Text>开始时间 {timeLabel(plan.startAt)}</Typography.Text>
        <Typography.Text>培训截止 {timeLabel(plan.dueAt)}</Typography.Text>
        <Typography.Text>审核截止 {timeLabel(plan.reviewUntil)}</Typography.Text>
        {plan.templateVersionId && <Typography.Text>模板版本 {plan.templateVersionId}</Typography.Text>}
        {plan.cancellationReason && <Typography.Text>取消原因 {plan.cancellationReason}</Typography.Text>}
      </Space>
    </Card>
    {!!plan.frozenTasks?.length && <Card title="冻结任务">
      <List dataSource={plan.frozenTasks} renderItem={(task) => <List.Item>
        {task.stageTitle} · {task.title}{task.courseTitle && ` · ${task.courseTitle} v${task.courseVersionNo}`}
      </List.Item>} />
    </Card>}
    {plan.publishProgress && <Card title="下发进度">
      已处理 {plan.publishProgress.successCount + plan.publishProgress.failedCount} / {plan.publishProgress.expectedCount} 人，
      成功 {plan.publishProgress.successCount} 人，失败 {plan.publishProgress.failedCount} 人
    </Card>}
    {plan.memberCount > 0 && canReadMembers && <Card title="冻结名单">
      <PlanError error={members.error} />
      <Table rowKey="id" pagination={false} loading={members.isFetching} dataSource={members.error ? [] : members.currentData?.items}
        columns={[
          { title: '员工', dataIndex: 'employeeName' },
          { title: '冻结部门', dataIndex: 'deptSnapshotName' },
          { title: '任务进度', render: (_, item) => item.completedCount + ' / ' + item.totalCount },
          { title: '结业结果', render: (_, item) => item.outcome === 'GRADUATED' ? '已结业' : item.outcome === 'NOT_GRADUATED' ? '未结业' : '—' },
        ]} />
      <Pagination current={memberPage} total={members.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setMemberPage} />
    </Card>}
    <Card title="审批记录">
      <List dataSource={plan.approvals} renderItem={(entry) => <List.Item>
        <Space orientation="vertical">
          <Typography.Text>{actions[entry.action]} · {timeLabel(entry.createdAt)}</Typography.Text>
          {entry.reason && <Typography.Text>{entry.reason}</Typography.Text>}
        </Space>
      </List.Item>} />
    </Card>
    <PlanError error={publishing.error} />
    <PlanError error={closing.error} />
    {owner && plan.jobId && actor?.permissionCodes.includes('job:read') && <PublishProgress key={plan.jobId} id={plan.jobId} onStatus={syncJobStatus} />}
    {plan.allowedCommands.includes('PUBLISH') && <Popconfirm title="确认下发已经批准的培训计划？" onConfirm={async () => {
      const result = await publish({ id: plan.id, revision: plan.revision, key: keyFor(String(plan.revision)) });
      if (result.data) {
        onTransition({ ...plan, ...result.data, allowedCommands: [] });
        void reload().then(onTransition).catch(() => undefined);
      }
    }}><Button type="primary" loading={publishing.isLoading}>下发培训</Button></Popconfirm>}
    {plan.allowedCommands.includes('CLOSE') && <Popconfirm title="关闭培训并归档结果？"
      description="关闭后将归档培训结果，员工无法继续提交任务，导师无法继续审核。"
      okText="确认关闭并归档" okButtonProps={{ danger: true }} onConfirm={async () => {
      const result = await closeTraining({ id: plan.id, revision: plan.revision });
      if (result.data) onTransition(result.data);
      else refresh();
    }}><Button danger loading={closing.isLoading}>关闭并归档</Button></Popconfirm>}
    <Space>{(['approve','reject','withdraw'] as const).filter((action) => plan.allowedCommands.includes(action.toUpperCase()))
      .map((action) => <Button key={action} type={action === 'approve' ? 'primary' : 'default'}
        onClick={() => setSelection(action)}>{actions[action.toUpperCase() as 'APPROVE' | 'REJECT' | 'WITHDRAW']}</Button>)}</Space>
    <Modal title={selection ? actions[selection.toUpperCase() as 'APPROVE' | 'REJECT' | 'WITHDRAW'] : undefined} open={Boolean(selection)}
      confirmLoading={state.isLoading} okButtonProps={{ disabled: (reasonNeeded && !reason.trim()) ||
        !selection || !plan.allowedCommands.includes(selection.toUpperCase()) }}
      onCancel={() => { if (!state.isLoading) close(); }}
      onOk={async () => {
        if (!selection) return;
        const result = await decide({ id: plan.id, revision: plan.revision, action: selection, ...(reasonNeeded ? { reason } : {}) });
        if (result.data) { close(); onTransition(result.data); }
        else if ('status' in result.error && result.error.status === 409) refresh();
      }}>
      <PlanError error={state.error} />
      {reasonNeeded && <Input.TextArea aria-label="原因" placeholder="请填写原因" maxLength={500} value={reason}
        disabled={state.isLoading} onChange={(event) => setReason(event.target.value)} />}
    </Modal>
  </Space>;
}

function PlanDetails({ id }: { id: string }) {
  const [load, query] = useLazyPlanQuery();
  const [initial, setInitial] = useState<PlanDetail>();
  const applyPlan = useCallback((value: PlanDetail) => {
    // 已完成的命令可能先于早发出的读取返回，保留较新的计划修订。
    setInitial((current) => current && current.revision > value.revision ? current : value);
  }, []);
  const canApprove = Boolean(useGetCurrentUserQuery().data?.permissionCodes.includes('training:plan:approve'));
  const reload = useCallback(() => load(id).unwrap(), [id, load]);
  useEffect(() => {
    let active = true;
    void reload().then((value) => { if (active) applyPlan(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [applyPlan, reload]);
  if (query.error && 'status' in query.error && [401, 403, 404].includes(Number(query.error.status))) {
    return <PlanError error={query.error} />;
  }
  if (!initial) return query.error ? <Space orientation="vertical">
    <PlanError error={query.error} />
    <Button loading={query.isFetching} onClick={() => { void reload().then(applyPlan).catch(() => undefined); }}>重试</Button>
  </Space> : <Spin />;
  return initial.draft ? <DraftEditor initial={{ ...initial, draft: initial.draft }} reload={reload}
    onTransition={applyPlan} /> : <FrozenPlan plan={initial} onTransition={applyPlan} canApprove={canApprove} reload={reload} />;
}

function PlanRoute() {
  const { id = '' } = useParams();
  return <PlanDetails key={id} id={id} />;
}

export default function Plans({ page = 'list' }: {
  page?: 'list' | 'new' | 'quick' | 'approvals' | 'transfers' | 'detail';
}) {
  const { data } = useGetCurrentUserQuery();
  const canCreate = Boolean(data?.permissionCodes.includes('training:plan:create'));
  const canApprove = Boolean(data?.permissionCodes.includes('training:plan:approve'));
  const canTransfer = Boolean(data?.permissionCodes.includes('training:plan:transfer-owner'));
  const canDirectPublish = canCreate && Boolean(data?.permissionCodes.includes('training:plan:direct-publish'));
  if (!canCreate && !canApprove && !canTransfer) return <Alert type="warning" title="无培训计划权限" />;
  switch (page) {
    case 'new':
      return canCreate ? <CreatePlan /> : <Alert type="warning" title="当前账号没有创建培训计划的权限" />;
    case 'quick':
      return canDirectPublish ? <QuickCreatePlan /> : <Alert type="warning" title="当前账号没有快速下发权限" />;
    case 'approvals':
      return canApprove ? <ApprovalList canCreate={canCreate} canTransfer={canTransfer} /> :
        <Alert type="warning" title="当前账号没有培训计划审批权限" />;
    case 'transfers':
      return canTransfer ? <TransferList canCreate={canCreate} canApprove={canApprove} /> :
        <Alert type="warning" title="当前账号没有培训计划接管权限" />;
    case 'detail':
      return <PlanRoute />;
    case 'list':
      if (canCreate) return <PlanList canApprove={canApprove} canTransfer={canTransfer} canDirectPublish={canDirectPublish} />;
      if (canApprove) return <ApprovalList canCreate={false} canTransfer={canTransfer} />;
      return <TransferList canCreate={false} canApprove={false} />;
  }
}
