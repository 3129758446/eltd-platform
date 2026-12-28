// 按计划范围展示当前账号可处理的成员导师分派。
import { Alert, Button, Input, Pagination, Space, Table, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../../../api';
import { useMentorAssignmentsQuery } from '../../../api/plans';
import type { MentorAssignment } from '../../../api/plans';
import { BackButton } from '../../../app/BackButton';
import { QueryError } from '../../../components/QueryError';
import { timeLabel } from '../../../utils/date-time';
import { ReplaceMentor } from '../components/ReplaceMentorDialog';

// 计划筛选改变时重建列表，清除上一计划的页码、关键词和当前选择。
export default function MentorAssignments() {
  const [params] = useSearchParams();
  const planId = params.get('planId') || undefined;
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
