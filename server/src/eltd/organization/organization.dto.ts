import { Type, Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsDefined, IsIn, IsInt, IsObject, IsString, IsUUID,
  Length, Max, Min, ValidateIf, ValidateNested, IsISO8601, Matches,
} from 'class-validator';
import { applyDecorators } from '@nestjs/common';

export type Status = 'ACTIVE' | 'INACTIVE';
export const statuses: Status[] = ['ACTIVE', 'INACTIVE'];
export const Optional = () => ValidateIf((_object, value) => value !== undefined);
export const Text = (max: number) => applyDecorators(
  Transform(({ value }) => typeof value === 'string' ? value.trim() : value),
  IsString(), Length(1, max),
);
export const Uuid = () => applyDecorators(
  Transform(({ value }) => typeof value === 'string' ? value.toLowerCase() : value), IsUUID(),
);
const NullableId = () => applyDecorators(
  ValidateIf((_object, value) => value !== null), IsDefined(), Uuid(),
);
const QueryInt = (max: number) => applyDecorators(
  Optional(),
  Transform(({ value }) => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value),
  IsInt(), Min(1), Max(max),
);

export class PageDto {
  @QueryInt(4294967295) page?: number;
  @QueryInt(100) pageSize?: number;
}

export class AuditListDto extends PageDto {
  @Optional() @Text(100) action?: string;
  @Optional() @Uuid() actorId?: string;
  @Optional() @Text(100) resourceType?: string;
  @Optional() @Uuid() resourceId?: string;
  @Optional() @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) from?: string;
  @Optional() @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) to?: string;
}

export class ListDto extends PageDto {
  @Optional() @IsIn(statuses) status?: Status;
  @Optional() @Text(100) keyword?: string;
}

export class EmployeeListDto extends ListDto {
  @Optional() @Uuid() deptId?: string;
  @Optional() @Uuid() positionId?: string;
  @Optional() @IsIn(['employeeNo', 'displayName', 'createdAt']) sort?: 'employeeNo' | 'displayName' | 'createdAt';
}

export class CreateDepartmentDto {
  @Text(120) name!: string;
  @NullableId() parentId!: string | null;
}

export class UpdateDepartmentDto {
  @Optional() @Text(120) name?: string;
  @ValidateIf((_object, value) => value !== undefined && value !== null) @Uuid() parentId?: string | null;
  @Optional() @IsIn(statuses) status?: Status;
}

export class CreatePositionDto {
  @Text(120) name!: string;
  @Text(64) code!: string;
}

export class UpdatePositionDto {
  @Optional() @Text(120) name?: string;
  @Optional() @IsIn(statuses) status?: Status;
}

export class CreateEmployeeDto {
  @Text(120) displayName!: string;
  @Text(64) employeeNo!: string;
  @Uuid() deptId!: string;
  @Uuid() positionId!: string;
}

export class UpdateEmployeeDto {
  @Optional() @Text(120) displayName?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @Uuid() positionId?: string;
  @Optional() @IsIn(statuses) status?: Status;
}

export class BindAccountDto {
  @NullableId() userId!: string | null;
}

export class CreateUserDto {
  @Text(120) displayName!: string;
  @Text(64) username!: string;
  @IsString() @Length(8, 128) initialPassword!: string;
}

export class UpdateUserDto {
  @Optional() @Text(120) displayName?: string;
  @Optional() @IsIn(statuses) status?: Status;
}

const PermissionCodes = () => applyDecorators(IsArray(), ArrayUnique(), IsString({ each: true }), Length(1, 64, { each: true }));

export class CreateRoleDto extends CreatePositionDto {
  @PermissionCodes() permissionCodes!: string[];
}

export class UpdateRoleDto extends UpdatePositionDto {
  @Optional() @PermissionCodes() permissionCodes?: string[];
}

export class ScopeDto {
  @IsIn(['ALL', 'DEPARTMENT', 'DEPARTMENT_TREE']) scopeType!: 'ALL' | 'DEPARTMENT' | 'DEPARTMENT_TREE';
  @NullableId() departmentId!: string | null;
}

export class RoleGrantDto {
  @Uuid() roleId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => ScopeDto)
  scopes!: ScopeDto[];
}

export class RoleGrantsDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;

  @IsArray() @ArrayMaxSize(100) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => RoleGrantDto)
  grants!: RoleGrantDto[];
}
