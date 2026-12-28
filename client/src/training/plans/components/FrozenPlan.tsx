// 展示冻结计划、审批历史、成员和下发结果，并处理当前允许的操作。
import { Button, Card, Input, List, Modal, Pagination, Popconfirm, Space, Table, Typography } from 'antd';
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../../../api';
import { useCloseTrainingPlanMutation } from '../../../api/learning';
import { useDecidePlanMutation, usePlanMembersQuery, usePublishTrainingPlanMutation } from '../../../api/plans';
import type { PlanDetail } from '../../../api/plans';
import { BackButton } from '../../../app/BackButton';
import { timeLabel } from '../../../utils/date-time';
import { useIdempotencyKey } from '../../../hooks/useIdempotencyKey';
import { root, statuses, actions } from '../model/plan-display';
import { CancelPlan } from './CancelPlan';
import { PlanError } from './PlanError';
import { PublishProgress } from './PublishProgress';
import { TransferOwner } from './TransferOwner';

// 界面以服务端返回的可用命令和当前成员范围决定操作入口。
export function FrozenPlan({ plan, onTransition, canApprove, reload }: {
  plan: PlanDetail; onTransition: (value: PlanDetail) => void; canApprove: boolean; reload: () => Promise<PlanDetail>;
}) {
  const [selection, setSelection] = useState<'approve' | 'reject' | 'withdraw'>();
  const [reason, setReason] = useState('');
  const [memberPage, setMemberPage] = useState(1);
  const [refreshError, setRefreshError] = useState<unknown>();
  const [decide, state] = useDecidePlanMutation();
  const [closeTraining, closing] = useCloseTrainingPlanMutation();
  const [publish, publishing] = usePublishTrainingPlanMutation();
  const keyFor = useIdempotencyKey();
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
