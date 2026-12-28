// 查询档案中的已保存任务和实践证据。
import { Button, Pagination, Space, Table } from 'antd';
import { useState } from 'react';
import { useTrainingProfileTasksQuery } from '../../api/profile';
import { QueryError } from '../../components/QueryError';
import { statusLabel } from '../model/learning-state';
import { refreshOnOpen, dateLabel } from '../model/profile-display';
import { Submissions } from './ProfileSubmissionsDialog';

// 仅当当前页仍包含目标任务时打开证据明细。
export function Evidence({ employeeId, planId }: { employeeId?: string; planId: string }) {
  const [page, setPage] = useState(1);
  const [task, setTask] = useState<{ id: string; title: string }>();
  const query = useTrainingProfileTasksQuery({ employeeId, planId, page }, refreshOnOpen);
  const data = query.error || query.isFetching ? undefined : query.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Button onClick={query.refetch} loading={query.isFetching}>刷新证据</Button>
    <QueryError error={query.error} />
    <Table rowKey="id" dataSource={data?.items} pagination={false} loading={query.isFetching} columns={[
      { title: '任务', dataIndex: 'title' }, { title: '课程版本', render: (_, row) => row.courseTitle ?? '—' },
      { title: '执行状态', render: (_, row) => statusLabel[row.status] ?? row.status },
      { title: '完成时间', render: (_, row) => dateLabel(row.completedAt) },
      { title: '实践记录', render: (_, row) => row.submissionCount ?
        <Button type="link" onClick={() => setTask(row)}>查看提交与审核</Button> : '—' },
    ]} />
    <Pagination current={page} total={data?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    {task && data?.items.some(({ id }) => id === task.id) &&
      <Submissions employeeId={employeeId} planId={planId} task={task} close={() => setTask(undefined)} />}
  </Space>;
}
