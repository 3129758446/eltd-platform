// 展示当前负责人管理的培训计划及相关业务入口。
import { Button, Input, Pagination, Select, Space, Table } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { usePlansQuery } from '../../../api/plans';
import type { PlanMode } from '../../../api/plans';
import { PlanError } from '../components/PlanError';
import { root, modes, statuses } from '../model/plan-display';

export default function PlanList({ canApprove, canTransfer, canDirectPublish }: {
  canApprove: boolean; canTransfer: boolean; canDirectPublish: boolean;
}) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<PlanMode>();
  const [keyword, setKeyword] = useState('');
  const result = usePlansQuery({ page, mode, keyword: keyword || undefined }, { refetchOnMountOrArgChange: true });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      <Input.Search aria-label="搜索计划名称" placeholder="计划名称" onSearch={(value) => { setKeyword(value.trim()); setPage(1); }} />
      <Select aria-label="培训模式" placeholder="筛选模式" options={modes} allowClear onChange={(value) => { setMode(value); setPage(1); }} />
      <Button type="primary" onClick={() => { void navigate(root + '/new'); }}>新建计划</Button>
      {canDirectPublish && <Button onClick={() => { void navigate(root + '/new/quick'); }}>新建快速培训</Button>}
      {canApprove && <Link to={root + '/approvals'}>计划审批</Link>}
      {canTransfer && <Link to={root + '/transfers'}>待接管计划</Link>}
    </Space>
    <PlanError error={result.error} />
    <Table rowKey="id" dataSource={result.error ? [] : result.currentData?.items} loading={result.isFetching} pagination={false}
      locale={!keyword && !mode && !result.error && !result.isFetching && result.currentData?.total === 0
        ? { emptyText: <Link to={root + '/new'}>还没有培训计划，创建第一条计划</Link> } : undefined}
      columns={[
        { title: '计划名称', render: (_, plan) => <Link to={root + '/' + plan.id}>{plan.name}</Link> },
        { title: '模式', render: (_, plan) => modes.find(({ value }) => value === plan.mode)?.label },
        { title: '状态', render: (_, plan) => statuses[plan.status] ?? plan.status },
      ]} />
    <Pagination current={page} total={result.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}
