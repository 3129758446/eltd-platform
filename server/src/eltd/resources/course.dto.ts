import { ArrayMaxSize, ArrayUnique, IsArray, IsIn, IsInt, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { ListDto, Optional, Status, Text, Uuid, statuses } from '../organization/organization.dto';

export class CourseListDto extends ListDto {
  @Optional() @Uuid() categoryId?: string;
}

export class CreateCourseDto {
  @Text(120) title!: string;
  @Uuid() categoryId!: string;
}

export class UpdateCourseDto {
  @Optional() @Text(120) title?: string;
  @Optional() @Uuid() categoryId?: string;
  @Optional() @IsIn(statuses) status?: Status;
}

export class CreateCourseVersionDto {
  @ValidateIf((_object, value) => value != null) @Uuid() sourceVersionId?: string | null;
}

export class CourseRevisionDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;
}

export class UnpublishCourseVersionDto extends CourseRevisionDto {
  @Text(500) reason!: string;
}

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
