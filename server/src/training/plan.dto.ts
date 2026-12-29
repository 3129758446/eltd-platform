// 定义计划模式、草稿、选人、审批和作业请求结构。DTO 校验数据形态，当前计划修订、人员覆盖和操作权限由 PlanService 核对。
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsDefined, IsIn, IsInt, IsISO8601, IsObject, IsUUID, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { PageDto, Optional, Text, Uuid } from '../organization/organization.dto';

export const modes = ['QUICK', 'PHASED'] as const;
export const planStatuses = ['DRAFT', 'PENDING', 'APPROVED', 'PUBLISHING', 'PUBLISH_FAILED', 'ACTIVE', 'CLOSED', 'CANCELLED'] as const;
export type PlanMode = typeof modes[number];

// 定义计划目录可用的分页及模式、状态、负责人筛选。
export class PlanListDto extends PageDto {
  @Optional() @IsIn(modes) mode?: PlanMode;
  @Optional() @IsIn(planStatuses) status?: typeof planStatuses[number];
  @Optional() @Uuid() ownerId?: string;
  @Optional() @Text(100) keyword?: string;
}

// 创建草稿只接收名称和培训模式。
export class PlanCreateDto {
  @Text(120) name!: string;
  @IsIn(modes) mode!: PlanMode;
}

// 先规范化 UUID 大小写，使列表去重的比较口径一致。
function NormalizeIds() {
  return Transform(({ value }) => Array.isArray(value)
    ? value.map((id: unknown) => typeof id === 'string' ? id.toLowerCase() : id) : value);
}

// 定义筛选全选可用的部门、岗位、关键词和在用状态。
export class EmployeeSelectionFilterDto {
  @Optional() @Uuid() deptId?: string;
  @Optional() @Uuid() positionId?: string;
  @Optional() @Text(100) keyword?: string;
  @Optional() @IsIn(['ACTIVE']) status?: 'ACTIVE';
}

export type PlanSelection = { mode: 'EXPLICIT'; ids: string[] } |
  { mode: 'ALL_MATCHING'; filter: EmployeeSelectionFilterDto; excludedIds: string[] };

// 约束两种名单结构及人数上限，按模式由业务层核对实际成员。
export class PlanSelectionDto {
  @IsIn(['EXPLICIT', 'ALL_MATCHING']) mode!: PlanSelection['mode'];
  @ValidateIf((dto, value) => dto.mode === 'EXPLICIT' || value !== undefined)
  @NormalizeIds() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @ArrayUnique() @IsUUID(undefined, { each: true })
  ids?: string[];
  @ValidateIf((dto, value) => dto.mode === 'ALL_MATCHING' || value !== undefined)
  @IsDefined() @IsObject() @ValidateNested() @Type(() => EmployeeSelectionFilterDto)
  filter?: EmployeeSelectionFilterDto;
  @ValidateIf((dto, value) => dto.mode === 'ALL_MATCHING' || value !== undefined)
  @NormalizeIds() @IsArray() @ArrayMaxSize(1000) @ArrayUnique() @IsUUID(undefined, { each: true })
  excludedIds?: string[];
}

// 预览必须绑定指定计划和草稿修订，并带上完整的选择条件。
export class SelectionPreviewDto {
  @Uuid() planId!: string;
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => PlanSelectionDto)
  selection!: PlanSelectionDto;
}

// 约束日期、选人和两种模式的字段格式。Service 根据计划模式校验字段组合。
export class PlanDraftDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
  @Text(120) name!: string;
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601({ strict: true, strictSeparator: true }) @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/)
  startAt!: string | null;
  @ValidateIf((_object, value) => value !== null)
  @IsISO8601({ strict: true, strictSeparator: true }) @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/)
  dueAt!: string | null;
  @ValidateIf((_object, value) => value !== null)
  @IsDefined() @IsObject() @ValidateNested() @Type(() => PlanSelectionDto)
  selection!: PlanSelectionDto | null;
  @Optional() @NormalizeIds() @IsArray() @ArrayMaxSize(10) @ArrayUnique() @IsUUID(undefined, { each: true })
  courseVersionIds?: string[];
  @ValidateIf((_object, value) => value != null) @Uuid() templateVersionId?: string | null;
  @ValidateIf((_object, value) => value != null) @Uuid() approverId?: string | null;
  @ValidateIf((_object, value) => value != null) @Uuid() mentorId?: string | null;
  @ValidateIf((_object, value) => value != null) @IsInt() @Min(0) @Max(4294967295) reviewGraceDays?: number | null;
}

// 为计划相关候选提供分页与关键词。
export class PlanEmployeeOptionsDto extends PageDto {
  @Optional() @Text(100) keyword?: string;
}

// 增加选人使用的计划、部门、岗位和员工状态筛选。
export class PlanRosterOptionsDto extends PlanEmployeeOptionsDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @Uuid() positionId?: string;
  @Optional() @IsIn(['ACTIVE']) status?: 'ACTIVE';
}

// 要求明确查询审批人或导师候选。
export class PlanAssigneeOptionsDto extends PlanEmployeeOptionsDto {
  @IsIn(['APPROVER', 'MENTOR']) kind!: 'APPROVER' | 'MENTOR';
}

// 校验并发控制所需的计划修订号格式。
export class PlanRevisionDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
}

// 提交审批或快速下发时要求预览 ID 和修订号。
export class PlanSubmitDto extends PlanRevisionDto {
  @Uuid() previewId!: string;
}

// 为需要说明原因的操作补充必填文本。
export class PlanReasonDto extends PlanRevisionDto {
  @Text(500) reason!: string;
}

// 在修订和原因之外指定新负责人账号。
export class TransferPlanOwnerDto extends PlanReasonDto {
  @Uuid() newOwnerId!: string;
}

// 在修订和原因之外指定替换导师账号。
export class ReassignMentorDto extends PlanReasonDto {
  @Uuid() mentorUserId!: string;
}

// 校验导师分派列表的分页、计划与搜索条件。
export class MentorAssignmentListDto extends PageDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Text(100) keyword?: string;
}

// 调用方指定看到的执行轮次，服务端可拒绝过期请求。
export class RetryPublishDto {
  @IsInt() @Min(1) @Max(4294967295) expectedAttempt!: number;
}

export const jobStatuses = ['QUEUED', 'RETRY_PENDING', 'RUNNING', 'SUCCEEDED', 'PARTIAL_SUCCESS', 'FAILED'] as const;

// 限定下发作业列表的业务类型、状态与计划筛选。
export class PublishJobsDto extends PageDto {
  @Optional() @IsIn(['PLAN_PUBLISH']) type?: 'PLAN_PUBLISH';
  @Optional() @IsIn(jobStatuses) status?: typeof jobStatuses[number];
  @Optional() @Uuid() planId?: string;
}

// 分页查询成员检查点，可按成功或失败过滤。
export class PublishJobItemsDto extends PageDto {
  @Optional() @IsIn(['SUCCEEDED', 'FAILED']) status?: 'SUCCEEDED' | 'FAILED';
}

// 描述单个批量重试项的作业 ID 及预期轮次。
class BatchRetryItemDto extends RetryPublishDto {
  @Uuid() jobId!: string;
}

// 校验批量重试的项数、逐项入参和作业 ID 唯一性。
export class BatchRetryPublishDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ArrayUnique((item: BatchRetryItemDto) => item?.jobId)
  @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => BatchRetryItemDto)
  items!: BatchRetryItemDto[];
}

// 定义审批待办和历史页的范围及搜索筛选。
export class PlanApprovalListDto extends PageDto {
  @Optional() @IsIn(['PENDING', 'HISTORY']) group?: 'PENDING' | 'HISTORY';
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @Text(100) keyword?: string;
}

// 定义冻结成员的部门和结业结果过滤。
export class PlanMembersDto extends PlanEmployeeOptionsDto {
  @Optional() @Uuid() deptId?: string;
  @Optional() @IsIn(['GRADUATED', 'NOT_GRADUATED']) outcome?: 'GRADUATED' | 'NOT_GRADUATED';
}
