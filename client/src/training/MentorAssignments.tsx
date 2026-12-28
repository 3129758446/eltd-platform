// 展示已授权计划的导师分派并处理替换。
import { timeLabel } from '../date-time';
import { Alert, Button, Input, Modal, Pagination, Space, Table, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BackButton } from '../app/BackButton';
import { useGetCurrentUserQuery } from '../api';
import { useMentorAssignmentsQuery, useReassignMentorMutation, useReplacementMentorsQuery } from '../api/plans';
import type { MentorAssignment } from '../api/plans';
import { QueryError } from '../components/QueryError';

function ReplaceMentor({ member, stale, onClose }: { member: MentorAssignment; stale: boolean; onClose: () => void }) {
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

export default function MentorAssignments() {
  const [params] = useSearchParams();
  const planId = params.get('planId') || undefined;
  // 从单个计划切换到全部计划时重置筛选和选择，浏览器前进与后退也遵循同一规则。
  return <AssignmentList key={planId ?? ''} planId={planId} />;
}

function AssignmentList({ planId }: { planId?: string }) {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [selected, setSelected] = useState<MentorAssignment>();
  const { data: user } = useGetCurrentUserQuery();
  const allowed = Boolean(user?.permissionCodes.includes('training:plan:reassign-mentor'));
  const query = useMentorAssignmentsQuery({ page, planId, keyword: keyword || undefined },
    { skip: !allowed, refetchOnMountOrArgChange: true, pollingInterval: 15000 });
  if (!allowed) return <Alert type="warning" title="无导师替换权限" />;
  const rows = query.error ? [] : query.currentData?.items ?? [];
  const current = rows.find((row) => row.id === selected?.id);
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Typography.Title level={3}>成员导师替换</Typography.Title>
    <Space wrap>
      <Input.Search aria-label="搜索计划或员工" placeholder="搜索计划或员工" maxLength={100}
        onSearch={(value) => { setKeyword(value.trim()); setPage(1); }} />
      <Button onClick={query.refetch} loading={query.isFetching}>刷新名单</Button>
      {planId && <BackButton to="/admin/mentor-assignments" label="返回全部计划" />}
    </Space>
    <QueryError error={query.error} />
    <Table rowKey="id" pagination={false} dataSource={rows} loading={query.isFetching} columns={[
      { title: '培训计划', dataIndex: 'planName' }, { title: '员工', dataIndex: 'employeeName' },
      { title: '当前部门', dataIndex: 'deptName' }, { title: '当前导师', render: (_, row) => row.mentorName ?? '未分配' },
      { title: '审核截止', render: (_, row) => timeLabel(row.reviewUntil) },
      { title: '操作', render: (_, row) => <Button disabled={query.isFetching} onClick={() => setSelected(row)}>替换导师</Button> },
    ]} />
    <Pagination current={page} pageSize={20} total={query.error ? 0 : query.currentData?.total ?? 0} showSizeChanger={false} onChange={setPage} />
    {page > 1 && query.currentData && !query.isFetching && !rows.length && <Button onClick={() => setPage(1)}>返回第一页</Button>}
    {selected && <ReplaceMentor member={selected} stale={current?.revision !== selected.revision} onClose={() => setSelected(undefined)} />}
  </Space>;
}
