import { IsIn } from 'class-validator';
import { Optional, Status, Text, statuses } from '../organization/organization.dto';

export class CreateCourseCategoryDto {
  @Text(120) name!: string;
}

export class UpdateCourseCategoryDto {
  @Optional() @Text(120) name?: string;
  @Optional() @IsIn(statuses) status?: Status;
}
