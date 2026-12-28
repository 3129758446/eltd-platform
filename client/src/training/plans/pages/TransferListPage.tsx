// 展示当前账号可接管的培训计划。
import { Button, Input, Pagination, Space, Table } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { usePlanTransferCandidatesQuery } from '../../../api/plans';
import { BackButton } from '../../../app/BackButton';
import { PlanError } from '../components/PlanError';
import { root, statuses } from '../model/plan-display';

export default function TransferList({ canCreate, canApprove }: { canCreate: boolean; canApprove: boolean }) {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const result = usePlanTransferCandidatesQuery({ page, keyword: keyword || undefined }, { refetchOnMountOrArgChange: true });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      {canCreate && <BackButton to={root} label="返回我的培训计划" />}
      {canApprove && <Link to={root + '/approvals'}>计划审批</Link>}
      <Input.Search aria-label="搜索待接管计划" placeholder="按计划名称搜索" maxLength={100}
        onSearch={(value) => { setKeyword(value.trim()); setPage(1); }} />
      <Button onClick={() => { void result.refetch(); }} loading={result.isFetching}>刷新待接管计划</Button>
    </Space>
    <PlanError error={result.error} />
    <Table rowKey="id" pagination={false} loading={result.isFetching} dataSource={result.error ? [] : result.currentData?.items}
      columns={[
        { title: '计划名称', render: (_, plan) => <Link to={root + '/' + plan.id}>{plan.name}</Link> },
        { title: '状态', render: (_, plan) => statuses[plan.status] ?? plan.status },
      ]} />
    <Pagination current={page} total={result.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}
