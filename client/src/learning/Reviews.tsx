// 提供导师审核列表和实践提交详情，保留计划范围筛选与审核导航。
import { BackButton } from '../app/BackButton';
import { Button, Card, Descriptions, Input, Modal, Pagination, Select, Space, Spin, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useDecidePracticeMutation, usePracticeSubmissionQuery, useReviewPlanOptionsQuery, useReviewQueueQuery } from '../api/learning';
import type { ReviewGroup } from '../api/learning';
import { QueryError } from '../components/QueryError';
import { PlanScopeFilters } from '../training/plans/components/PlanScopeFilters';
import { usePlanListLocation } from '../training/plans/model/plan-list-location';
import { FileDownloadButton } from '../components/FileDownloadButton';
import { statusLabel, timeLabel, useBoundary } from './learning-state';

const root = '/admin/reviews';
const labels: Record<ReviewGroup, string> = { PENDING: '待审核', EXPIRED: '已截止', APPROVED: '已通过', RETURNED: '已退回', HISTORY: '全部记录' };
const groups = Object.entries(labels).map(([value, label]) => ({ value: value as ReviewGroup, label }));

export function ReviewQueue() {
  const { params, page, setPage, setFilter } = usePlanListLocation();
  const group = groups.find(({ value }) => value === params.get('group'))?.value ?? 'PENDING';
  const planId = params.get('planId') || undefined;
  const [plan, setPlan] = useState<{ value: string; label: ReactNode }>();
  const [optionPage, setOptionPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const plans = useReviewPlanOptionsQuery({ page: optionPage, pageSize: 20, keyword: keyword || undefined },
    { refetchOnMountOrArgChange: true, pollingInterval: 15_000 });
  const options = plans.error ? [] : plans.currentData?.items.map(({ id, name }) => ({ value: id, label: name })) ?? [];
  const optionTotal = plans.error ? 0 : plans.data?.total ?? 0;
  const searchPlans = (value: string) => {
    setKeyword(value.trim().slice(0, 120));
    setOptionPage(1);
  };
  const query = useReviewQueueQuery({ page, group, planId, deptId: params.get('deptId') || undefined },
    { refetchOnMountOrArgChange: true, pollingInterval: 15_000 });
  const rows = query.error ? [] : query.currentData?.items ?? [];
  const boundary = rows.filter((row) => row.nextBoundaryAt).sort((a, b) => a.nextBoundaryAt!.localeCompare(b.nextBoundaryAt!))[0];
  useBoundary(boundary, query.refetch);
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <Select aria-label="审核状态" value={group} options={groups} onChange={(value) => setFilter('group', value)} />
      <Select aria-label="培训计划筛选" placeholder="全部培训计划" style={{ minWidth: 220 }} allowClear labelInValue
        value={planId ? { value: planId, label: plan?.value === planId ? plan.label : options.find(({ value }) => value === planId)?.label ?? '指定培训计划' } : undefined}
        options={options} loading={plans.isFetching}
        showSearch={{ filterOption: false, onSearch: searchPlans }}
        onOpenChange={(open) => { if (!open) searchPlans(''); }}
        onChange={(value) => {
          setPlan(value);
          setFilter('planId', value?.value);
          searchPlans('');
        }}
        popupRender={(menu) => <>{menu}{optionTotal > 20 && <div onMouseDown={(event) => event.preventDefault()}>
          <Pagination size="small" current={optionPage} pageSize={20} total={optionTotal} showSizeChanger={false} onChange={setOptionPage} />
        </div>}</>} />
    </Space>
    <PlanScopeFilters planName={options.find(({ value }) => value === planId)?.label} />
    <QueryError error={plans.error} />
    <QueryError error={query.error} />
    <Table rowKey="submissionId" loading={query.isFetching} dataSource={rows} pagination={false}
      columns={[
        { title: '实践任务', render: (_, item) => <Link to={{ pathname: root + '/' + item.submissionId, search: params.toString() }}>{item.taskTitle}</Link> },
        { title: '员工', dataIndex: 'employeeName' },
        { title: '提交时间', render: (_, item) => timeLabel(item.submittedAt) },
        { title: '状态', render: (_, item) => labels[item.group] },
      ]} />
    <Pagination current={page} total={query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    {page > 1 && !query.error && query.currentData && !query.isFetching && !rows.length &&
      <Button onClick={() => setPage(1)}>返回第一页</Button>}
  </Space>;
}

export function ReviewDetails() {
  const { id = '' } = useParams();
  // 切换提交时重建审核表单，避免沿用上一条提交的操作和理由。
  return <SubmissionDetails key={id} id={id} />;
}

function SubmissionDetails({ id }: { id: string }) {
  const [params] = useSearchParams();
  const result = usePracticeSubmissionQuery(id, { refetchOnMountOrArgChange: true });
  const [decide, decision] = useDecidePracticeMutation();
  const [action, setAction] = useState<'APPROVE' | 'RETURN'>();
  const [reason, setReason] = useState('');
  const data = result.error ? undefined : result.currentData;
  useBoundary(data, result.refetch);
  const back = <BackButton to={{ pathname: root, search: params.toString() }} label="返回导师审核" />;
  if (result.error) return <Space orientation="vertical">{back}<QueryError error={result.error} /></Space>;
  if (!data || result.isFetching) return <Spin />;
  const reviewable = data.allowedCommands.includes('REVIEW');
  const close = () => { setAction(undefined); setReason(''); decision.reset(); };
  return <Space orientation="vertical" style={{ width: '100%' }}>
    {back}
    <Typography.Title level={3}>{data.context.taskTitle} <Tag>{statusLabel[data.displayStatus]}</Tag></Typography.Title>
    <Descriptions items={[
      { key: 'employee', label: '员工', children: data.context.employeeName },
      { key: 'instructions', label: '实践说明', children: data.context.instructions },
      { key: 'criteria', label: '验收标准', children: data.context.acceptanceCriteria },
      { key: 'submitted', label: '提交时间', children: timeLabel(data.submittedAt) },
    ]} />
    <Card title={'第 ' + data.attemptNo + ' 次提交'}>
      <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{data.content}</Typography.Paragraph>
      {data.attachment && <FileDownloadButton file={data.attachment} />}
      {data.review && <Typography.Text>{data.review.decision === 'APPROVE' ? '已通过' : '已退回'} {data.review.reason}</Typography.Text>}
    </Card>
    {reviewable && <Space>
      <Button type="primary" onClick={() => setAction('APPROVE')}>通过</Button>
      <Button danger onClick={() => setAction('RETURN')}>退回</Button>
    </Space>}
    <Modal title={action === 'RETURN' ? '退回实践成果' : '通过实践验收'} open={reviewable && Boolean(action)} confirmLoading={decision.isLoading}
      okButtonProps={{ disabled: !reviewable || (action === 'RETURN' && !reason.trim()) }} onCancel={close}
      onOk={async () => {
        if (!action || !reviewable) return;
        const response = await decide({ id, revision: data.taskRevision, decision: action, ...(action === 'RETURN' ? { reason } : {}) });
        if (response.data) close();
        else void result.refetch();
      }}>
      <QueryError error={decision.error} />
      {action === 'RETURN' && <Input.TextArea aria-label="退回原因" maxLength={500} value={reason}
        onChange={(event) => setReason(event.target.value)} />}
    </Modal>
  </Space>;
}

