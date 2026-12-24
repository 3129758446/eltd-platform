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

  @Get('departments/tree')
  async tree(@Headers('authorization') auth?: string) {
    return success(await this.work.run(auth, false, (access) => this.org.tree(access)));
  }

  @Post('departments')
  async createDepartment(@Headers('authorization') auth: string | undefined, @Body() dto: CreateDepartmentDto) {
    return success(await this.work.run(auth, true, (access) => this.org.createDepartment(access, dto)));
  }

  @Patch('departments/:id')
  async updateDepartment(@Headers('authorization') auth: string | undefined, @Param('id', id) departmentId: string, @Body() dto: UpdateDepartmentDto) {
    return success(await this.work.run(auth, true, (access) => this.org.updateDepartment(access, departmentId, dto)));
  }

  @Get('positions')
  async positions(@Headers('authorization') auth: string | undefined, @Query() query: ListDto) {
    return success(await this.work.run(auth, false, (access) => this.org.positions(access, query)));
  }

  @Post('positions')
  async createPosition(@Headers('authorization') auth: string | undefined, @Body() dto: CreatePositionDto) {
    return success(await this.work.run(auth, true, (access) => this.org.createPosition(access, dto)));
  }

  @Patch('positions/:id')
  async updatePosition(@Headers('authorization') auth: string | undefined, @Param('id', id) positionId: string, @Body() dto: UpdatePositionDto) {
    return success(await this.work.run(auth, true, (access) => this.org.updatePosition(access, positionId, dto)));
  }

  @Get('employees')
  async employees(@Headers('authorization') auth: string | undefined, @Query() query: EmployeeListDto) {
    return success(await this.work.run(auth, false, (access) => this.org.employees(access, query)));
  }

  @Post('employees')
  async createEmployee(@Headers('authorization') auth: string | undefined, @Body() dto: CreateEmployeeDto) {
    return success(await this.work.run(auth, true, (access) => this.org.createEmployee(access, dto)));
  }

  @Get('employees/:id')
  async employee(@Headers('authorization') auth: string | undefined, @Param('id', id) employeeId: string) {
    return success(await this.work.run(auth, false, (access) => this.org.employee(access, employeeId)));
  }

  @Patch('employees/:id')
  async updateEmployee(@Headers('authorization') auth: string | undefined, @Param('id', id) employeeId: string, @Body() dto: UpdateEmployeeDto) {
    return success(await this.work.run(auth, true, (access) => this.org.updateEmployee(access, employeeId, dto)));
  }

  @Delete('employees/:id')
  async deleteEmployee(@Headers('authorization') auth: string | undefined, @Param('id', id) employeeId: string) {
    return this.auditWrite(auth, (access, requestId) => this.org.deleteEmployee(access, employeeId, requestId));
  }

  @Get('system/roles')
  async roles(@Headers('authorization') auth: string | undefined, @Query() query: ListDto) {
    return success(await this.work.run(auth, false, (access) => this.system.roles(access, query)));
  }

  @Post('system/roles')
  async createRole(@Headers('authorization') auth: string | undefined, @Body() dto: CreateRoleDto) {
    return this.auditWrite(auth, (access, requestId) => this.system.createRole(access, dto, requestId));
  }

  @Patch('system/roles/:id')
  async updateRole(@Headers('authorization') auth: string | undefined, @Param('id', id) roleId: string, @Body() dto: UpdateRoleDto) {
    return this.auditWrite(auth, (access, requestId) => this.system.updateRole(access, roleId, dto, requestId));
  }

  @Get('system/permissions')
  async permissions(@Headers('authorization') auth?: string) {
    return success(await this.work.run(auth, false, (access) => this.system.permissions(access)));
  }

  @Get('system/users/:id/role-grants')
  async grants(@Headers('authorization') auth: string | undefined, @Param('id', id) userId: string) {
    return success(await this.work.run(auth, false, (access) => this.system.grants(access, userId)));
  }

  @Put('system/users/:id/role-grants')
  async replaceGrants(@Headers('authorization') auth: string | undefined, @Param('id', id) userId: string, @Body() dto: RoleGrantsDto) {
    return this.auditWrite(auth, (access, requestId) => this.system.replaceGrants(access, userId, dto, requestId));
  }

  @Get('system/audit-logs')
  async auditLogs(@Headers('authorization') auth: string | undefined, @Query() query: AuditListDto) {
    return success(await this.work.run(auth, false, (access) => this.system.auditLogs(access, query)));
  }

  private async auditWrite<T>(auth: string | undefined, action: (access: OrganizationAccess, requestId: string) => Promise<T>) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => action(access, requestId)), requestId);
  }
}
