// 列出授权范围内的培训结果导出作业。
import { Pagination, Space, Table, Tag } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useResultExportsQuery } from '../../../api/result-exports';
import { JobToolbar } from '../../../components/JobToolbar';
import { QueryError } from '../../../components/QueryError';
import { resultExportPolling, resultExportDate, resultExportsPath, resultExportStates } from '../model/result-export-display';

export default function ResultExportListPage() {
  const [page, setPage] = useState(1);
  const result = useResultExportsQuery({ page }, resultExportPolling);
  const data = result.error ? undefined : result.currentData;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <JobToolbar backTo="/admin/analytics" backLabel="返回培训统计" refreshing={result.isFetching} onRefresh={result.refetch} />
    <QueryError error={result.error} />
    <Table rowKey="id" dataSource={data?.items} loading={result.isFetching && !data} pagination={false} columns={[
      { title: '作业', render: (_, row) => <Link to={resultExportsPath + '/' + row.id}>查看导出作业</Link> },
      { title: '状态', render: (_, row) => <Tag>{resultExportStates[row.status] ?? row.status}</Tag> },
      { title: '已导出记录', dataIndex: 'successCount' },
      { title: '创建时间', render: (_, row) => resultExportDate(row.createdAt) },
      { title: '完成时间', render: (_, row) => resultExportDate(row.finishedAt) },
    ]} />
    <Pagination current={page} total={data?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}
