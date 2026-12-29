// 展示员工导入作业列表，并提供上传和刷新入口。
import { Pagination, Space, Table, Tag } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useActivePageNavigation } from '@/hooks/useActivePageNavigation';
import { useEmployeeImportsQuery } from '@/api/employee-import';
import { timeLabel } from '@/utils/date-time';
import { EmployeeImportUpload } from '../components/EmployeeImportUpload';
import { importJobPolling, importJobsPath, importJobStates } from '../model/employee-import-display';

export default function EmployeeImportListPage() {
  const navigate = useActivePageNavigation();
  const [page, setPage] = useState(1);
  const jobs = useEmployeeImportsQuery({ page }, importJobPolling);
  const result = jobs.error ? undefined : jobs.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <EmployeeImportUpload refreshing={jobs.isFetching} refresh={jobs.refetch} listError={jobs.error}
      onCreated={(id) => { void navigate(importJobsPath + '/' + id); }} />
    <Table rowKey="id" dataSource={result?.items} pagination={false} loading={jobs.isFetching && !result} columns={[
      { title: '导入文件', render: (_, row) => <Link to={importJobsPath + '/' + row.id}>{row.fileName}</Link> },
      { title: '创建人', dataIndex: 'requesterName' },
      { title: '状态', render: (_, row) => <Tag>{importJobStates[row.status] ?? row.status}</Tag> },
      { title: '成功', dataIndex: 'successCount' },
      { title: '失败', dataIndex: 'failedCount' },
      { title: '创建时间', render: (_, row) => timeLabel(row.createdAt) },
      { title: '完成时间', render: (_, row) => timeLabel(row.finishedAt) },
    ]} />
    <Pagination current={page} pageSize={20} total={result?.total ?? 0} onChange={setPage} showSizeChanger={false} />
  </Space>;
}
