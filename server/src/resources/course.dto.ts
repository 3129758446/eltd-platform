// 定义课程目录和版本稿的输入结构。课程归属、草稿访问、发布资格和附件权限由 Service 检查。
import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { ListDto, Optional, Status, Text, Uuid, statuses } from '../organization/organization.dto';

// 在通用分页列表上增加分类筛选。
export class CourseListDto extends ListDto {
  @Optional() @Uuid() categoryId?: string;
}

// 要求课程标题和所属分类 ID。
export class CreateCourseDto {
  @Text(120) title!: string;
  @Uuid() categoryId!: string;
}

// 限制可局部更新的课程基础字段。
export class UpdateCourseDto {
  @Optional() @Text(120) title?: string;
  @Optional() @Uuid() categoryId?: string;
  @Optional() @IsIn(statuses) status?: Status;
}

// 指定要复制的版本 ID，留空时创建空草稿。
export class CreateCourseVersionDto {
  @ValidateIf((_object, value) => value != null) @Uuid() sourceVersionId?: string | null;
}

// 约束版本修订号，供写入时比较当前状态。
export class CourseRevisionDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
}

// 在修订号之外要求下架原因。
export class UnpublishCourseVersionDto extends CourseRevisionDto {
  @Text(500) reason!: string;
}

// 校验草稿正文、预计时长和附件 ID 数组，并统一文件标识的大小写。
export class SaveCourseDraftDto extends CourseRevisionDto {
  @Text(120) title!: string;
  @IsString() @Length(0, 1000) summary!: string;
  @IsString() @Length(0, 200000) content!: string;
  @IsInt() @Min(0) @Max(1440) estimatedMinutes!: number;
  @Transform(({ value }) => Array.isArray(value)
    ? value.map((id: unknown) => typeof id === 'string' ? id.toLowerCase() : id) : value)
  @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsUUID(undefined, { each: true })
  fileIds!: string[];
}
