// 暴露部门、岗位、员工、角色和审计接口。组织事务建立当前身份，Service 按权限码和数据范围决定可见或可写记录。
import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Put, Query, UsePipes } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { success } from '../auth/auth.errors';
import { canonicalId as id, eltdValidation } from '../common/request-validation';
import { OrganizationAccess, OrganizationTransactions } from './organization-access';
import { OrganizationService } from './organization.service';
import { OrganizationSystemService } from './organization-system.service';
import {
  AuditListDto, CreateDepartmentDto, CreateEmployeeDto, CreatePositionDto, CreateRoleDto,
  EmployeeListDto, ListDto, RoleGrantsDto, UpdateDepartmentDto, UpdateEmployeeDto, UpdatePositionDto,
  UpdateRoleDto,
} from './organization.dto';

@Controller('api/v1')
@UsePipes(eltdValidation)
export class OrganizationController {
  constructor(
    private readonly work: OrganizationTransactions,
    private readonly org: OrganizationService,
    private readonly system: OrganizationSystemService,
  ) {}

  // GET /api/v1/departments/tree。读取部门树及有权查看的在用员工数量。
  @Get('departments/tree')
  async tree(@Headers('authorization') auth?: string) {
    return success(await this.work.run(auth, false, (access) => this.org.tree(access)));
  }

  // POST /api/v1/departments。新建部门，Service 校验父级及组织维护权限。
  @Post('departments')
  async createDepartment(@Headers('authorization') auth: string | undefined, @Body() dto: CreateDepartmentDto) {
    return success(await this.work.run(auth, true, (access) => this.org.createDepartment(access, dto)));
  }

  // PATCH /api/v1/departments/:id。编辑名称、上下级或状态，交由 Service 校验组织树约束。
  @Patch('departments/:id')
  async updateDepartment(@Headers('authorization') auth: string | undefined, @Param('id', id) departmentId: string, @Body() dto: UpdateDepartmentDto) {
    return success(await this.work.run(auth, true, (access) => this.org.updateDepartment(access, departmentId, dto)));
  }

  // GET /api/v1/positions。按筛选条件查询岗位及可见人数。
  @Get('positions')
  async positions(@Headers('authorization') auth: string | undefined, @Query() query: ListDto) {
    return success(await this.work.run(auth, false, (access) => this.org.positions(access, query)));
  }

  // POST /api/v1/positions。创建有唯一编码的岗位。
  @Post('positions')
  async createPosition(@Headers('authorization') auth: string | undefined, @Body() dto: CreatePositionDto) {
    return success(await this.work.run(auth, true, (access) => this.org.createPosition(access, dto)));
  }

  // PATCH /api/v1/positions/:id。修改岗位名称或启停状态。
  @Patch('positions/:id')
  async updatePosition(@Headers('authorization') auth: string | undefined, @Param('id', id) positionId: string, @Body() dto: UpdatePositionDto) {
    return success(await this.work.run(auth, true, (access) => this.org.updatePosition(access, positionId, dto)));
  }

  // GET /api/v1/employees。查询授权范围内的员工，并附带角色和档案入口权限。
  @Get('employees')
  async employees(@Headers('authorization') auth: string | undefined, @Query() query: EmployeeListDto) {
    return success(await this.work.run(auth, false, (access) => this.org.employees(access, query)));
  }

  // POST /api/v1/employees。新增员工并开通工号登录。
  @Post('employees')
  async createEmployee(@Headers('authorization') auth: string | undefined, @Body() dto: CreateEmployeeDto) {
    return success(await this.work.run(auth, true, (access) => this.org.createEmployee(access, dto)));
  }

  // GET /api/v1/employees/:id。读取指定员工及其可见的目录信息。
  @Get('employees/:id')
  async employee(@Headers('authorization') auth: string | undefined, @Param('id', id) employeeId: string) {
    return success(await this.work.run(auth, false, (access) => this.org.employee(access, employeeId)));
  }

  // PATCH /api/v1/employees/:id。修改员工资料、组织归属或状态。
  @Patch('employees/:id')
  async updateEmployee(@Headers('authorization') auth: string | undefined, @Param('id', id) employeeId: string, @Body() dto: UpdateEmployeeDto) {
    return success(await this.work.run(auth, true, (access) => this.org.updateEmployee(access, employeeId, dto)));
  }

  // DELETE /api/v1/employees/:id。处理员工删除，Service 检查管理员权限及业务引用。
  @Delete('employees/:id')
  async deleteEmployee(@Headers('authorization') auth: string | undefined, @Param('id', id) employeeId: string) {
    return this.auditWrite(auth, (access, requestId) => this.org.deleteEmployee(access, employeeId, requestId));
  }

  // GET /api/v1/system/roles。查询系统角色和自定义角色。
  @Get('system/roles')
  async roles(@Headers('authorization') auth: string | undefined, @Query() query: ListDto) {
    return success(await this.work.run(auth, false, (access) => this.system.roles(access, query)));
  }

  // POST /api/v1/system/roles。创建自定义角色和权限集合。
  @Post('system/roles')
  async createRole(@Headers('authorization') auth: string | undefined, @Body() dto: CreateRoleDto) {
    return this.auditWrite(auth, (access, requestId) => this.system.createRole(access, dto, requestId));
  }

  // PATCH /api/v1/system/roles/:id。调整允许编辑的角色及权限。
  @Patch('system/roles/:id')
  async updateRole(@Headers('authorization') auth: string | undefined, @Param('id', id) roleId: string, @Body() dto: UpdateRoleDto) {
    return this.auditWrite(auth, (access, requestId) => this.system.updateRole(access, roleId, dto, requestId));
  }

  // GET /api/v1/system/permissions。读取权限字典，供角色维护界面使用。
  @Get('system/permissions')
  async permissions(@Headers('authorization') auth?: string) {
    return success(await this.work.run(auth, false, (access) => this.system.permissions(access)));
  }

  // GET /api/v1/system/users/:id/role-grants。读取指定账号的当前角色、范围和修订号。
  @Get('system/users/:id/role-grants')
  async grants(@Headers('authorization') auth: string | undefined, @Param('id', id) userId: string) {
    return success(await this.work.run(auth, false, (access) => this.system.grants(access, userId)));
  }

  // PUT /api/v1/system/users/:id/role-grants。根据修订号整组替换角色授权，并登记审计。
  @Put('system/users/:id/role-grants')
  async replaceGrants(@Headers('authorization') auth: string | undefined, @Param('id', id) userId: string, @Body() dto: RoleGrantsDto) {
    return this.auditWrite(auth, (access, requestId) => this.system.replaceGrants(access, userId, dto, requestId));
  }

  // GET /api/v1/system/audit-logs。按动作、资源和时间查询授权可读的审计记录。
  @Get('system/audit-logs')
  async auditLogs(@Headers('authorization') auth: string | undefined, @Query() query: AuditListDto) {
    return success(await this.work.run(auth, false, (access) => this.system.auditLogs(access, query)));
  }

  // 为需要审计的操作生成请求 ID，交给 Service 写入审计，并将同一个 ID 返回给调用方。
  private async auditWrite<T>(auth: string | undefined, action: (access: OrganizationAccess, requestId: string) => Promise<T>) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => action(access, requestId)), requestId);
  }
}
