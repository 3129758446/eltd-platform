// 确认取消培训计划，并按当前修订执行取消。
import { Button, Input, Modal, Space, Typography } from 'antd';
import { useState } from 'react';
import { useCancelTrainingPlanMutation } from '../../../api/plans';
import type { PlanDetail } from '../../../api/plans';
import { PlanError } from './PlanError';

export function CancelPlan({ plan, disabled, dirty, onTransition, onConflict }: {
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
