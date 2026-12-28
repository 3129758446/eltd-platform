// 显示来自 URL 的计划和部门范围，并支持清除范围筛选。
import { Button, Space, Tag } from 'antd';
import { useSearchParams } from 'react-router-dom';

export function PlanScopeFilters({ planName }: { planName?: string }) {
  const [params, setParams] = useSearchParams();
  const planId = params.get('planId');
  const deptId = params.get('deptId');
  if (!planId && !deptId) return null;

  return <Space wrap>
    {planId && <Tag title={planId}>{planName ? `培训计划 ${planName}` : '已按培训计划筛选'}</Tag>}
    {deptId && <Tag title={deptId}>已按部门筛选</Tag>}
    <Button size="small" onClick={() => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        next.delete('planId');
        next.delete('deptId');
        next.delete('page');
        return next;
      });
    }}>清除范围筛选</Button>
  </Space>;
}
