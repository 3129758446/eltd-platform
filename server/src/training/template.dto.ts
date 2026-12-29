// 定义培养模板的列表筛选、版本复制和完整编排结构。版本归属、资源可引用性和发布权限由 Service 校验。
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDefined, IsIn, IsInt, IsString, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ListDto, Optional, PageDto, Text, Uuid } from '../organization/organization.dto';
import { CourseRevisionDto } from '../resources/course.dto';

// 为模板列表增加岗位维度的可选筛选。
export class TemplateListDto extends ListDto {
  @Optional() @Uuid() positionId?: string;
}

// 校验课程或岗位候选查询的分页与关键词。
export class TemplateCourseOptionsDto extends PageDto {
  @Optional() @Text(100) keyword?: string;
}

// 定义模板名称、可空岗位及说明。
export class TemplateCreateDto {
  @Text(120) name!: string;
  @ValidateIf((_object, value) => value !== null) @Uuid() positionId!: string | null;
  @IsString() @Length(0, 1000) description!: string;
}

// 校验复制所需的来源版本 ID。
export class TemplateCopyDto {
  @Uuid() sourceVersionId!: string;
}

// 约束任务顺序与类型字段，阅读任务引用课程版本，实践任务包含说明与验收标准。
export class TemplateTaskDto {
  @Uuid() id!: string;
  @Text(120) title!: string;
  @IsInt() @Min(1) @Max(100) sortOrder!: number;
  @IsIn(['READ', 'PRACTICE']) type!: 'READ' | 'PRACTICE';
  @ValidateIf((task, value) => task.type === 'READ' || value !== undefined)
  @Uuid() courseVersionId?: string;
  @ValidateIf((task, value) => task.type === 'PRACTICE' || value !== undefined)
  @Text(5000) instructions?: string;
  @ValidateIf((task, value) => task.type === 'PRACTICE' || value !== undefined)
  @Text(5000) acceptanceCriteria?: string;
}

// 校验阶段标识、顺序、建议天数和嵌套任务。
export class TemplateStageDto {
  @Uuid() id!: string;
  @Text(120) title!: string;
  @IsInt() @Min(1) @Max(10) sortOrder!: number;
  @ValidateIf((_object, value) => value !== null)
  @IsInt() @Min(1) @Max(365) suggestedDays!: number | null;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsDefined({ each: true })
  @ValidateNested({ each: true }) @Type(() => TemplateTaskDto)
  tasks!: TemplateTaskDto[];
}

// 描述完整编排内容，供草稿导入使用。
export class TemplateContentDto extends TemplateCreateDto {
  @IsArray() @ArrayMaxSize(10) @IsDefined({ each: true })
  @ValidateNested({ each: true }) @Type(() => TemplateStageDto)
  stages!: TemplateStageDto[];
}

// 在完整编排内容上增加并发校验用的修订号。
export class TemplateDraftDto extends TemplateContentDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
}

// 沿用版本修订格式，供发布模板时校验。
export class TemplateRevisionDto extends CourseRevisionDto {}
