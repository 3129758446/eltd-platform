import { IsIn } from 'class-validator';
import { Optional, PageDto, Text, Uuid } from '../organization/organization.dto';

export class AnalyticsFilterDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

export const analyticsMetrics = ['ALL', 'GRADUATED', 'OVERDUE', 'OVERDUE_REVIEW_OPEN', 'OVERDUE_AWAITING_ARCHIVE', 'NOT_GRADUATED'] as const;
export class AnalyticsMembersDto extends PageDto implements AnalyticsFilterDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @IsIn(analyticsMetrics) metric?: typeof analyticsMetrics[number];
}

export class AnalyticsPlansDto extends PageDto {
  @Optional() @Text(120) keyword?: string;
}
