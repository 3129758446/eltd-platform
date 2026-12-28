// 按审批分组和 URL 筛选展示当前账号的审批计划。
import { Button, Input, Pagination, Select, Space, Table } from 'antd';
import { Link } from 'react-router-dom';
import { usePlanApprovalsQuery } from '../../../api/plans';
import { BackButton } from '../../../app/BackButton';
import { timeLabel } from '../../../utils/date-time';
import { PlanError } from '../components/PlanError';
import { PlanScopeFilters } from '../components/PlanScopeFilters';
import { root, statuses } from '../model/plan-display';
import { usePlanListLocation } from '../model/plan-list-location';

export default function ApprovalList({ canCreate, canTransfer }: { canCreate: boolean; canTransfer: boolean }) {
  const { params, page, setPage, setFilter } = usePlanListLocation();
  const group = params.get('group') === 'HISTORY' ? 'HISTORY' : 'PENDING';
  const keyword = params.get('keyword') || undefined;
  const planId = params.get('planId') || undefined;
  const result = usePlanApprovalsQuery({ page, group, keyword, planId,
    deptId: params.get('deptId') || undefined },
    { refetchOnMountOrArgChange: true, pollingInterval: group === 'PENDING' ? 15_000 : 0 });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <Space wrap>
      {canCreate && <BackButton to={root} label="返回我的培训计划" />}
      {canTransfer && <Link to={root + '/transfers'}>待接管计划</Link>}
      <Select aria-label="审批范围" value={group} options={[{ value: 'PENDING', label: '待审批' }, { value: 'HISTORY', label: '审批历史' }]}
        onChange={(value) => setFilter('group', value)} />
      <Input.Search key={keyword} defaultValue={keyword} aria-label="搜索审批计划" placeholder="按计划名称搜索" maxLength={100}
        onSearch={(value) => setFilter('keyword', value.trim())} />
    </Space>
    <PlanScopeFilters planName={result.error ? undefined : result.currentData?.items.find(({ id }) => id === planId)?.name} />
    <PlanError error={result.error} />
    <Table rowKey="id" pagination={false} loading={result.isFetching} dataSource={result.error ? [] : result.currentData?.items}
      columns={[
        { title: '计划', render: (_, plan) => plan.status === 'DRAFT' ? plan.name : <Link to={root + '/' + plan.id}>{plan.name}</Link> },
        { title: '当前状态', render: (_, plan) => statuses[plan.status] ?? plan.status },
        { title: '培训截止时间', render: (_, plan) => timeLabel(plan.dueAt) },
      ]} />
    <Pagination current={page} total={result.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
    {page > 1 && !result.error && result.currentData && !result.isFetching && !result.currentData.items.length &&
      <Button onClick={() => setPage(1)}>返回第一页</Button>}
  </Space>;
}
