// 定义课程分类的新建与编辑字段。分类名称唯一性与维护权限由 Service 校验。
import { IsIn } from 'class-validator';
import { Optional, Status, Text, statuses } from '../organization/organization.dto';

// 校验新分类的名称。
export class CreateCourseCategoryDto {
  @Text(120) name!: string;
}

// 接收要更新的分类名称或启停状态。
export class UpdateCourseCategoryDto {
  @Optional() @Text(120) name?: string;
  @Optional() @IsIn(statuses) status?: Status;
}
