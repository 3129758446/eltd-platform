import { Type } from 'class-transformer';
import { IsDefined, IsIn, IsInt, IsObject, Max, Min, ValidateNested } from 'class-validator';
import { Optional, PageDto, Text, Uuid } from '../organization/organization.dto';

export class AnalyticsFilterDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

export const analyticsMetrics = ['ALL', 'GRADUATED', 'OVERDUE', 'OVERDUE_REVIEW_OPEN', 'OVERDUE_AWAITING_ARCHIVE', 'NOT_GRADUATED'] as const;
export class ResultExportFilterDto extends AnalyticsFilterDto {
  @Optional() @IsIn(analyticsMetrics) metric?: typeof analyticsMetrics[number];
}

export class ResultExportDto {
  @IsDefined() @IsObject() @ValidateNested() @Type(() => ResultExportFilterDto) filter!: ResultExportFilterDto;
}

export class RetryResultExportDto {
  @IsInt() @Min(1) @Max(4294967295) expectedAttempt!: number;
}

export class AnalyticsMembersDto extends PageDto implements AnalyticsFilterDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @IsIn(analyticsMetrics) metric?: typeof analyticsMetrics[number];
}

export class AnalyticsPlansDto extends PageDto {
  @Optional() @Text(120) keyword?: string;
}
