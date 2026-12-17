import type { ReactNode } from 'react';
import { Card, Pagination, Space, Statistic, Typography } from 'antd';

export function StatCard({
  icon,
  label,
  value,
  subValue,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  subValue: string;
}) {
  return (
    <Card>
      <Statistic title={<Space>{icon}{label}</Space>} value={value} />
      {subValue && <Typography.Text type="secondary">{subValue}</Typography.Text>}
    </Card>
  );
}

export function PaginationBar({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}) {
  return (
    <Pagination
      align="end"
      style={{ marginTop: 16 }}
      current={page}
      pageSize={pageSize}
      total={total}
      showSizeChanger
      pageSizeOptions={[10, 20, 50]}
      onChange={(nextPage, nextPageSize) => {
        if (nextPageSize !== pageSize) {
          onPageSizeChange(nextPageSize);
          return;
        }
        onPageChange(nextPage);
      }}
      onShowSizeChange={(_, size) => onPageSizeChange(size)}
      showTotal={(count) => `共 ${count} 条`}
    />
  );
}
