import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDefined, IsIn, IsInt, IsString, Length, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ListDto, Optional, PageDto, Text, Uuid } from '../organization/organization.dto';
import { CourseRevisionDto } from '../resources/course.dto';

export class TemplateListDto extends ListDto {
  @Optional() @Uuid() positionId?: string;
}

export class TemplateCourseOptionsDto extends PageDto {
  @Optional() @Text(100) keyword?: string;
}

export class TemplateCreateDto {
  @Text(120) name!: string;
  @ValidateIf((_object, value) => value !== null) @Uuid() positionId!: string | null;
  @IsString() @Length(0, 1000) description!: string;
}

export class TemplateCopyDto {
  @Uuid() sourceVersionId!: string;
}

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

export class TemplateContentDto extends TemplateCreateDto {
  @IsArray() @ArrayMaxSize(10) @IsDefined({ each: true })
  @ValidateNested({ each: true }) @Type(() => TemplateStageDto)
  stages!: TemplateStageDto[];
}

export class TemplateDraftDto extends TemplateContentDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
}

export class TemplateRevisionDto extends CourseRevisionDto {}
