// 选择并确认新负责人，提交后刷新计划或返回待接管列表。
import { Alert, Button, Input, Modal, Pagination, Space, Table, Typography } from 'antd';
import { useState } from 'react';
import { useActivePageNavigation } from '@/hooks/useActivePageNavigation';
import { usePlanOwnerOptionsQuery, useTransferPlanOwnerMutation } from '@/api/plans';
import type { PlanDetail } from '@/api/plans';
import { root } from '../model/plan-display';
import { QueryError } from '@/components/QueryError';

// 接管后的可见范围可能变化，提交结果后重新校验计划访问权限。
export function TransferOwner({ plan, actorId, onTransition, reload }: {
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
  const navigate = useActivePageNavigation();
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
        <QueryError error={options.error ?? state.error} />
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
