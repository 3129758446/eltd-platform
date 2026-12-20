import { IsIn, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { Optional, PageDto, Text, Uuid } from '../organization/organization.dto';

export class LearningPlanListDto extends PageDto {
  @Optional() @IsIn(['ACTIVE', 'CLOSED']) status?: 'ACTIVE' | 'CLOSED';
}

export class TaskRevisionDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
}

export class PracticeSubmissionDto extends TaskRevisionDto {
  @Text(10000) content!: string;
  @ValidateIf((_object, value) => value != null) @Uuid() attachmentId?: string | null;
}

export class PracticeReviewDto extends TaskRevisionDto {
  @IsIn(['APPROVE', 'RETURN']) decision!: 'APPROVE' | 'RETURN';
  @ValidateIf((dto, value) => dto.decision === 'RETURN' || value != null) @Text(500) reason?: string | null;
}

export const reviewGroups = ['PENDING', 'EXPIRED', 'APPROVED', 'RETURNED', 'HISTORY'] as const;

export class ReviewListDto extends PageDto {
  @Optional() @IsIn(reviewGroups) group?: typeof reviewGroups[number];
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

export class WorkbenchFiltersDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

export class WorkbenchPageDto extends PageDto implements WorkbenchFiltersDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

export class ReviewPlanOptionsDto extends PageDto {
  @Optional() @Text(120) keyword?: string;
}
