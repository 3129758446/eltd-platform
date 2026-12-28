// 查询并分页展示授权范围内的审计记录。
import { Input, Space, Table } from 'antd';
import { useState } from 'react';
import { useAuditLogsQuery } from '../../api/organization';
import type { AuditEvent } from '../../api/organization';
import { QueryError } from '../../components/QueryError';
import { timeLabel } from '../../utils/date-time';

export function AuditLogTab() {
  const [query, setQuery] = useState<{ page: number; pageSize: number; action?: string }>({ page: 1, pageSize: 20 });
  const { currentData: cachedPage, error, isFetching } = useAuditLogsQuery(query, { refetchOnMountOrArgChange: true });
  const currentData = error ? undefined : cachedPage;
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Input.Search placeholder="筛选操作代码" allowClear maxLength={100}
      onSearch={(action) => setQuery((old) => ({ ...old, page: 1, action: action.trim() || undefined }))} />
    <QueryError error={error} />
    <Table<AuditEvent> rowKey="id" loading={isFetching} dataSource={currentData?.items}
      pagination={{ current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })) }}
      columns={[
        { title: '时间', dataIndex: 'createdAt', render: (value: string) => timeLabel(value) },
        { title: '操作', dataIndex: 'action' },
        { title: '资源类型', dataIndex: 'resourceType' },
        { title: '资源 ID', dataIndex: 'resourceId' },
        { title: '操作者 ID', dataIndex: 'actorId', render: (id: string | null) => id ?? '系统' },
        { title: '请求 ID', dataIndex: 'requestId' },
      ]} />
  </Space>;
}
