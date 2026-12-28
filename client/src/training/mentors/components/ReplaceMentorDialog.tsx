// 读取符合条件的导师，并提交指定成员的替换命令。
import { Alert, Input, Modal, Pagination, Space, Table, Typography } from 'antd';
import { useState } from 'react';
import { useReassignMentorMutation, useReplacementMentorsQuery } from '../../../api/plans';
import type { MentorAssignment } from '../../../api/plans';
import { QueryError } from '../../../components/QueryError';

// 候选范围变化或修订过期时禁止提交，服务端仍会核对当前导师和候选资格。
export function ReplaceMentor({ member, stale, onClose }: { member: MentorAssignment; stale: boolean; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [candidateId, setCandidateId] = useState<string>();
  const [reason, setReason] = useState('');
  const options = useReplacementMentorsQuery({ planId: member.planId, memberId: member.id, page, pageSize: 10, keyword: keyword || undefined },
    { skip: stale, refetchOnMountOrArgChange: true });
  const [replace, state] = useReassignMentorMutation();
  const conflict = state.error && 'status' in state.error && state.error.status === 409;
  const invalidCandidate = state.error && 'status' in state.error && state.error.status === 422;
  const blocked = stale || conflict || Boolean(options.error) || options.isFetching;
  // 权限变更后，候选列表可能先更新。仅允许提交仍出现在当前候选页的人选。
  const candidate = options.currentData?.items.find(({ id }) => id === candidateId);
  return <Modal title={'替换导师 · ' + member.employeeName} open okText="确认替换" confirmLoading={state.isLoading}
    okButtonProps={{ disabled: !candidate || !reason.trim() || blocked }} onCancel={() => { if (!state.isLoading) onClose(); }}
    onOk={async () => {
      if (!candidate || !reason.trim() || blocked || state.isLoading) return;
      const result = await replace({ planId: member.planId, memberId: member.id, revision: member.revision, mentorUserId: candidate.id, reason });
      if (result.data) onClose();
      else if ('status' in result.error && result.error.status === 422) setCandidateId(undefined);
    }}>
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Typography.Text>当前导师 {member.mentorName ?? '未分配'}</Typography.Text>
      {stale && <Alert type="warning" title="成员或计划已更新，请关闭后重新选择" />}
      <QueryError error={state.error ?? options.error} />
      <Input.Search aria-label="搜索候选导师" placeholder="搜索候选导师" maxLength={100} disabled={stale || state.isLoading}
        onSearch={(value) => { setKeyword(value.trim()); setCandidateId(undefined); setPage(1); }} />
      <Table rowKey="id" size="small" pagination={false} loading={options.isFetching} dataSource={options.error ? [] : options.currentData?.items}
        rowSelection={{ type: 'radio', selectedRowKeys: candidate ? [candidate.id] : [],
          getCheckboxProps: () => ({ disabled: stale || state.isLoading }), onChange: (_keys, rows) => {
            if (invalidCandidate) state.reset();
            setCandidateId(rows[0]?.id);
          } }}
        columns={[{ title: '候选导师', dataIndex: 'displayName' }]} />
      <Pagination current={page} pageSize={10} total={options.currentData?.total ?? 0} showSizeChanger={false}
        disabled={stale || state.isLoading} onChange={(next) => { setPage(next); setCandidateId(undefined); }} />
      <Input.TextArea aria-label="替换原因" placeholder="填写替换原因" maxLength={500} value={reason}
        disabled={stale || state.isLoading} onChange={(event) => setReason(event.target.value)} />
    </Space>
  </Modal>;
}
