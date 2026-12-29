// 定义统计和导出的范围、指标与执行轮次。调用者能访问的计划或部门由统计和导出服务计算。
import { Type } from 'class-transformer';
import { IsDefined, IsIn, IsInt, IsObject, Max, Min, ValidateNested } from 'class-validator';
import { Optional, PageDto, Text, Uuid } from '../organization/organization.dto';

// 定义计划与部门两个可选的维度范围。
export class AnalyticsFilterDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
}

const analyticsMetrics = ['ALL', 'GRADUATED', 'OVERDUE', 'OVERDUE_REVIEW_OPEN', 'OVERDUE_AWAITING_ARCHIVE', 'NOT_GRADUATED'] as const;
// 在统计范围上增加导出所用的成员指标筛选。
export class ResultExportFilterDto extends AnalyticsFilterDto {
  @Optional() @IsIn(analyticsMetrics) metric?: typeof analyticsMetrics[number];
}

// 校验创建导出请求的嵌套筛选结构。
export class ResultExportDto {
  @IsDefined() @IsObject() @ValidateNested() @Type(() => ResultExportFilterDto) filter!: ResultExportFilterDto;
}

// 校验调用方看到的导出执行轮次。
export class RetryResultExportDto {
  @IsInt() @Min(1) @Max(4294967295) expectedAttempt!: number;
}

// 定义成员明细的分页、范围和指标，和导出保持相同筛选口径。
export class AnalyticsMembersDto extends PageDto implements AnalyticsFilterDto {
  @Optional() @Uuid() planId?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @IsIn(analyticsMetrics) metric?: typeof analyticsMetrics[number];
}

// 校验统计计划选项的关键词与分页。
export class AnalyticsPlansDto extends PageDto {
  @Optional() @Text(120) keyword?: string;
}
