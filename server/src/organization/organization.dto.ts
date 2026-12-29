// 定义组织与角色接口的分页、筛选及写入字段。部门覆盖范围、转授权和目标账号资格在事务中重新校验。
import { Type, Transform } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsDefined, IsIn, IsInt, IsObject, IsString, IsUUID,
  Length, Max, Min, ValidateIf, ValidateNested, IsISO8601, Matches,
} from 'class-validator';
import { applyDecorators } from '@nestjs/common';

export type Status = 'ACTIVE' | 'INACTIVE';
export const statuses: Status[] = ['ACTIVE', 'INACTIVE'];
// 字段省略时跳过校验，显式传入 null 仍由对应约束判断。
export const Optional = () => ValidateIf((_object, value) => value !== undefined);
// 去除首尾空白后验证非空文本及长度。
export const Text = (max: number) => applyDecorators(
  Transform(({ value }) => typeof value === 'string' ? value.trim() : value),
  IsString(), Length(1, max),
);
// 将 UUID 统一成小写后校验格式。
export const Uuid = () => applyDecorators(
  Transform(({ value }) => typeof value === 'string' ? value.toLowerCase() : value), IsUUID(),
);
// 要求调用方明确提供 UUID 或 null。
const NullableId = () => applyDecorators(
  ValidateIf((_object, value) => value !== null), IsDefined(), Uuid(),
);
// 将查询字符串中的正整数转为数字，并限制范围。
const QueryInt = (max: number) => applyDecorators(
  Optional(),
  Transform(({ value }) => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value),
  IsInt(), Min(1), Max(max),
);

// 约束页码和分页大小，缺省值由查询逻辑补充。
export class PageDto {
  @QueryInt(4294967295) page?: number;
  @QueryInt(100) pageSize?: number;
}

// 定义审计筛选条件，时间范围要求携带时区。
export class AuditListDto extends PageDto {
  @Optional() @Text(100) action?: string;
  @Optional() @Uuid() actorId?: string;
  @Optional() @Text(100) resourceType?: string;
  @Optional() @Uuid() resourceId?: string;
  @Optional() @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) from?: string;
  @Optional() @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) to?: string;
}

// 提供通用分页、启停状态和关键词过滤。
export class ListDto extends PageDto {
  @Optional() @IsIn(statuses) status?: Status;
  @Optional() @Text(100) keyword?: string;
}

// 限制员工目录的部门、岗位筛选和可用排序字段。
export class EmployeeListDto extends ListDto {
  @Optional() @Uuid() deptId?: string;
  @Optional() @Uuid() positionId?: string;
  @Optional() @IsIn(['employeeNo', 'displayName', 'createdAt']) sort?: 'employeeNo' | 'displayName' | 'createdAt';
}

// 定义部门名称与父级，根部门传 null。
export class CreateDepartmentDto {
  @Text(120) name!: string;
  @NullableId() parentId!: string | null;
}

// 支持部分更新，显式 null 可请求改为根部门。
export class UpdateDepartmentDto {
  @Optional() @Text(120) name?: string;
  @ValidateIf((_object, value) => value !== undefined && value !== null) @Uuid() parentId?: string | null;
  @Optional() @IsIn(statuses) status?: Status;
}

// 校验新岗位的名称和编码。
export class CreatePositionDto {
  @Text(120) name!: string;
  @Text(64) code!: string;
}

// 定义岗位可修改的名称与状态。
export class UpdatePositionDto {
  @Optional() @Text(120) name?: string;
  @Optional() @IsIn(statuses) status?: Status;
}

// 要求姓名、工号及部门、岗位 ID。
export class CreateEmployeeDto {
  @Text(120) displayName!: string;
  @Text(64) employeeNo!: string;
  @Uuid() deptId!: string;
  @Uuid() positionId!: string;
}

// 限制可修改的员工资料、归属和状态字段。
export class UpdateEmployeeDto {
  @Optional() @Text(120) displayName?: string;
  @Optional() @Uuid() deptId?: string;
  @Optional() @Uuid() positionId?: string;
  @Optional() @IsIn(statuses) status?: Status;
}

// 校验权限码列表的类型、长度和唯一性。
const PermissionCodes = () => applyDecorators(IsArray(), ArrayUnique(), IsString({ each: true }), Length(1, 64, { each: true }));

// 接收新角色的基本资料和权限码列表。
export class CreateRoleDto extends CreatePositionDto {
  @PermissionCodes() permissionCodes!: string[];
}

// 支持更新角色资料及可选权限集合。
export class UpdateRoleDto extends UpdatePositionDto {
  @Optional() @PermissionCodes() permissionCodes?: string[];
}

// 描述全组织、单部门或包含子部门的数据范围字段。
export class ScopeDto {
  @IsIn(['ALL', 'DEPARTMENT', 'DEPARTMENT_TREE']) scopeType!: 'ALL' | 'DEPARTMENT' | 'DEPARTMENT_TREE';
  @NullableId() departmentId!: string | null;
}

// 描述单个角色及其一个或多个授权范围。
class RoleGrantDto {
  @Uuid() roleId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => ScopeDto)
  scopes!: ScopeDto[];
}

// 接收当前修订和整组角色授权，供 Service 校验后替换。
export class RoleGrantsDto {
  @IsInt() @Min(1) @Max(4294967295) revision!: number;

  @IsArray() @ArrayMaxSize(100) @IsObject({ each: true })
  @ValidateNested({ each: true }) @Type(() => RoleGrantDto)
  grants!: RoleGrantDto[];
}
