// 按路由读取计划详情，协调修订版本和刷新，并选择草稿或冻结视图。
import { Button, Space, Spin } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../../../api';
import { useLazyPlanQuery } from '../../../api/plans';
import type { PlanDetail } from '../../../api/plans';
import { FrozenPlan } from '../components/FrozenPlan';
import { DraftEditor } from '../components/PlanDraftEditor';
import { PlanError } from '../components/PlanError';

function PlanDetails({ id }: { id: string }) {
  const [load, query] = useLazyPlanQuery();
  const [initial, setInitial] = useState<PlanDetail>();
  const applyPlan = useCallback((value: PlanDetail) => {
    // 已完成的命令可能先于早发出的读取返回，保留较新的计划修订。
    setInitial((current) => current && current.revision > value.revision ? current : value);
  }, []);
  const canApprove = Boolean(useGetCurrentUserQuery().data?.permissionCodes.includes('training:plan:approve'));
  const reload = useCallback(() => load(id).unwrap(), [id, load]);
  useEffect(() => {
    let active = true;
    void reload().then((value) => { if (active) applyPlan(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [applyPlan, reload]);
  if (query.error && 'status' in query.error && [401, 403, 404].includes(Number(query.error.status))) {
    return <PlanError error={query.error} />;
  }
  if (!initial) return query.error ? <Space orientation="vertical">
    <PlanError error={query.error} />
    <Button loading={query.isFetching} onClick={() => { void reload().then(applyPlan).catch(() => undefined); }}>重试</Button>
  </Space> : <Spin />;
  return initial.draft ? <DraftEditor initial={{ ...initial, draft: initial.draft }} reload={reload}
    onTransition={applyPlan} /> : <FrozenPlan plan={initial} onTransition={applyPlan} canApprove={canApprove} reload={reload} />;
}

export default function PlanRoute() {
  const { id = '' } = useParams();
  return <PlanDetails key={id} id={id} />;
}
