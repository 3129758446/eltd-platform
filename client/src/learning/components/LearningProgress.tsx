// 统一展示计划与学习任务的完成进度。
import { Progress } from 'antd';
import type { LearnerPlan } from '../../api/learning';

export function ProgressValue({ completedCount, totalCount }: Pick<LearnerPlan, 'completedCount' | 'totalCount'>) {
  return <Progress percent={totalCount ? Math.round(100 * completedCount / totalCount) : 0}
    format={() => completedCount + ' / ' + totalCount} />;
}
