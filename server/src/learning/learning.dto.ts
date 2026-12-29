// 定义学习、实践审核和待办接口的入参。员工归属、导师责任、截止窗口和有效操作在学习服务内校验。
import { IsIn, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { Optional, PageDto, Text, Uuid } from '../organization/organization.dto';

// 按进行中或已关闭状态筛选本人培训计划。
export class LearningPlanListDto extends PageDto {
  @Optional() @IsIn(['ACTIVE', 'CLOSED']) status?: 'ACTIVE' | 'CLOSED';
}

// 校验学习任务命令的修订号格式。
export class TaskRevisionDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
}

// 接收实践正文及可选附件 ID。
export class PracticeSubmissionDto extends TaskRevisionDto {
  @Text(10000) content!: string;
  @ValidateIf((_object, value) => value != null) @Uuid() attachmentId?: string | null;
}

// 限定通过或退回两种操作，退回时必须填写原因。
export class PracticeReviewDto extends TaskRevisionDto {
  @IsIn(['APPROVE', 'RETURN']) decision!: 'APPROVE' | 'RETURN';
  @ValidateIf((dto, value) => dto.decision === 'RETURN' || value != null) @Text(500) reason?: string | null;
}

const reviewGroups = ['PENDING', 'EXPIRED', 'APPROVED', 'RETURNED', 'HISTORY'] as const;

// 定义审核队列的分组、计划和部门筛选。
export class ReviewListDto extends PageDto {
  @Optional() @IsIn(reviewGroups) group?: typeof reviewGroups[number];
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

// 定义待办汇总可接收的计划与部门范围参数。
export class WorkbenchFiltersDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

// 为待办明细增加分页参数。
export class WorkbenchPageDto extends PageDto implements WorkbenchFiltersDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

// 校验审核计划选项的关键词和分页。
export class ReviewPlanOptionsDto extends PageDto {
  @Optional() @Text(120) keyword?: string;
}
