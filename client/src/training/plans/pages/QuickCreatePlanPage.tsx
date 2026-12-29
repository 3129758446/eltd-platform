// 配置快速培训，保存草稿并预览员工，确认后直接下发。
import { Button, Form, Input, List, Modal, Select, Space, Typography } from 'antd';
import { useContext, useEffect, useRef, useState } from 'react';
import { Link, useBlocker } from 'react-router-dom';
import { useActivePageNavigation } from '@/hooks/useActivePageNavigation';
import {
  useCreatePlanMutation, usePreviewSelectionMutation, usePublishTrainingPlanMutation, useQuickCourseOptionsQuery,
  useSavePlanDraftMutation,
} from '@/api/plans';
import type { PlanDetail, PlanSelection } from '@/api/plans';
import { BackButton } from '@/app/BackButton';
import { timeLabel } from '@/utils/date-time';
import { useIdempotencyKey } from '@/hooks/useIdempotencyKey';
import { WorkspaceDraftContext } from '@/app/workspace-draft';
import { PlanEmployeePicker } from '../components/PlanEmployeePicker';
import { QueryError } from '@/components/QueryError';
import { inputDate } from '../model/draft-form';
import { root } from '../model/plan-display';

type QuickFields = { name: string; startAt: string; dueAt: string; courseVersionIds: string[]; selection: PlanSelection };

export default function QuickCreatePlan() {
  const navigate = useActivePageNavigation();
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
  const keyFor = useIdempotencyKey();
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
    <QueryError error={creating.error ?? saving.error ?? previewing.error} />
    <QueryError error={courses.error} />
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
      <QueryError error={publishing.error} />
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
