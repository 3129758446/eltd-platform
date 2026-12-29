// 收集计划名称和模式，创建草稿后进入详情。
import { Button, Card, Form, Input, Select, Space } from 'antd';
import { useActivePageNavigation } from '@/hooks/useActivePageNavigation';
import { useCreatePlanMutation } from '@/api/plans';
import type { PlanMode } from '@/api/plans';
import { BackButton } from '@/app/BackButton';
import { QueryError } from '@/components/QueryError';
import { root, modes } from '../model/plan-display';

export default function CreatePlan() {
  const [create, result] = useCreatePlanMutation();
  const navigate = useActivePageNavigation();
  return <Space orientation="vertical">
    <BackButton to={root} label="返回培训计划" />
    <Card title="新建培训计划">
      <QueryError error={result.error} />
      <Form<{ name: string; mode: PlanMode }> layout="vertical" initialValues={{ mode: 'PHASED' }} disabled={result.isLoading}
        onFinish={async (values) => {
          const response = await create(values);
          if (response.data) navigate(root + '/' + response.data.id, { replace: true });
        }}>
        <Form.Item name="name" label="计划名称" rules={[{ required: true, whitespace: true }]}><Input aria-label="计划名称" maxLength={120} /></Form.Item>
        <Form.Item name="mode" label="培训模式" rules={[{ required: true }]}><Select options={modes} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={result.isLoading}>创建草稿</Button>
      </Form>
    </Card>
  </Space>;
}
