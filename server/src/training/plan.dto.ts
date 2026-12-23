import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsDefined, IsIn, IsInt, IsISO8601, IsObject, IsUUID, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { PageDto, Optional, Text, Uuid } from '../organization/organization.dto';

export const modes = ['QUICK', 'PHASED'] as const;
export const planStatuses = ['DRAFT', 'PENDING', 'APPROVED', 'PUBLISHING', 'PUBLISH_FAILED', 'ACTIVE', 'CLOSED', 'CANCELLED'] as const;
export type PlanMode = typeof modes[number];

export class PlanListDto extends PageDto {
  @Optional() @IsIn(modes) mode?: PlanMode;
  @Optional() @IsIn(planStatuses) status?: typeof planStatuses[number];
  @Optional() @Uuid() ownerId?: string;
  @Optional() @Text(100) keyword?: string;
}

export class PlanCreateDto {
  @Text(120) name!: string;
  @IsIn(modes) mode!: PlanMode;
}

function NormalizeIds() {
  return Transform(({ value }) => Array.isArray(value)
    ? value.map((id: unknown) => typeof id === 'string' ? id.toLowerCase() : id) : value);
}

export class EmployeeSelectionFilterDto {
  @Optional() @Uuid() deptId?: string;
  @Optional() @Uuid() positionId?: string;
  @Optional() @Text(100) keyword?: string;
  @Optional() @IsIn(['ACTIVE']) status?: 'ACTIVE';
}

export type PlanSelection = { mode: 'EXPLICIT'; ids: string[] } |
  { mode: 'ALL_MATCHING'; filter: EmployeeSelectionFilterDto; excludedIds: string[] };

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

export class SelectionPreviewDto {
  @Uuid() planId!: string;
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => PlanSelectionDto)
  selection!: PlanSelectionDto;
}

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

export class PlanEmployeeOptionsDto extends PageDto {
  @Optional() @Text(100) keyword?: string;
}

export class PlanRosterOptionsDto extends PlanEmployeeOptionsDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @Uuid() positionId?: string;
  @Optional() @IsIn(['ACTIVE']) status?: 'ACTIVE';
}

export class PlanAssigneeOptionsDto extends PlanEmployeeOptionsDto {
  @IsIn(['APPROVER', 'MENTOR']) kind!: 'APPROVER' | 'MENTOR';
}

export class PlanRevisionDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
}

export class PlanSubmitDto extends PlanRevisionDto {
  @Uuid() previewId!: string;
}

export class PlanReasonDto extends PlanRevisionDto {
  @Text(500) reason!: string;
}

export class TransferPlanOwnerDto extends PlanReasonDto {
  @Uuid() newOwnerId!: string;
}

export class ReassignMentorDto extends PlanReasonDto {
  @Uuid() mentorUserId!: string;
}

export class MentorAssignmentListDto extends PageDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Text(100) keyword?: string;
}

export class RetryPublishDto {
  @IsInt() @Min(1) @Max(4294967295) expectedAttempt!: number;
}

export const jobStatuses = ['QUEUED', 'RETRY_PENDING', 'RUNNING', 'SUCCEEDED', 'PARTIAL_SUCCESS', 'FAILED'] as const;

export class PublishJobsDto extends PageDto {
  @Optional() @IsIn(['PLAN_PUBLISH']) type?: 'PLAN_PUBLISH';
  @Optional() @IsIn(jobStatuses) status?: typeof jobStatuses[number];
  @Optional() @Uuid() planId?: string;
}

export class PublishJobItemsDto extends PageDto {
  @Optional() @IsIn(['SUCCEEDED', 'FAILED']) status?: 'SUCCEEDED' | 'FAILED';
}

export class BatchRetryItemDto extends RetryPublishDto {
  @Uuid() jobId!: string;
}

export class BatchRetryPublishDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ArrayUnique((item: BatchRetryItemDto) => item?.jobId)
  @IsObject({ each: true }) @ValidateNested({ each: true }) @Type(() => BatchRetryItemDto)
  items!: BatchRetryItemDto[];
}

export class PlanApprovalListDto extends PageDto {
  @Optional() @IsIn(['PENDING', 'HISTORY']) group?: 'PENDING' | 'HISTORY';
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @Text(100) keyword?: string;
}

export class PlanMembersDto extends PlanEmployeeOptionsDto {
  @Optional() @Uuid() deptId?: string;
  @Optional() @IsIn(['GRADUATED', 'NOT_GRADUATED']) outcome?: 'GRADUATED' | 'NOT_GRADUATED';
}
