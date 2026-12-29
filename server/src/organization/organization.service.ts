// 负责部门树、岗位、员工目录及员工生命周期。写入依据组织维护权限或员工管理范围，员工与登录账号的变更一并处理。
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { recordAudit } from '../common/audit';
import { profileReadScope } from '../learning/profile-access';
import { EntityManager } from 'typeorm';
import {
  Department, ListFilter, OrganizationAccess, conflict, departmentSql, forbidden, notFound, revokeAccountSessions, unique, validate,
} from './organization-access';
import {
  CreateDepartmentDto, CreateEmployeeDto, CreatePositionDto, EmployeeListDto, ListDto, Status,
  UpdateDepartmentDto, UpdateEmployeeDto, UpdatePositionDto,
} from './organization.dto';
import { createEmployeeLogin, requireAvailableEmployeeNo } from './employee-account';

type DepartmentNode = Department & { activeEmployeeCount: number | null; children: DepartmentNode[] };
type Position = { id: string; code: string; name: string; status: Status };
type Employee = {
  id: string; employeeNo: string; displayName: string; deptId: string; positionId: string;
  userId: string | null; status: Status;
};
type EmployeeRole = { code: string; name: string };

const employeeFields = `id, employee_no AS employeeNo, display_name AS displayName, dept_id AS deptId,
  position_id AS positionId, user_id AS userId, status`;
const sortColumns = { employeeNo: 'employee_no', displayName: 'display_name', createdAt: 'created_at' } as const;

@Injectable()
export class OrganizationService {
  // 读取授权范围内的部门树，并为可读范围补充员工数。
  async tree(access: OrganizationAccess) {
    const departments: Department[] = await access.tx.query(departmentSql + ' ORDER BY name, id');
    const scope = await access.departments('org:read', departments);
    const employeeScope = await access.departmentScope('employee:read', departments);
    const countScope = scope && employeeScope !== undefined
      ? new Set([...scope].filter((id) => !employeeScope || employeeScope.has(id))) : employeeScope;
    const counts = await this.activeEmployeeCounts(access.tx, 'dept_id', countScope);
    const visible = scope && new Set(scope);
    const byId = new Map(departments.map((d) => [d.id, d]));
    if (visible) {
      for (const id of [...visible]) {
        let parent = byId.get(id)?.parentId;
        while (parent && !visible.has(parent)) {
          visible.add(parent);
          parent = byId.get(parent)?.parentId;
        }
      }
    }
    const nodes = new Map<string, DepartmentNode>();
    for (const department of departments) {
      if (!visible || visible.has(department.id)) {
        nodes.set(department.id, { ...department, activeEmployeeCount: null, children: [] });
      }
    }
    const roots: DepartmentNode[] = [];
    for (const node of nodes.values()) {
      const parent = node.parentId ? nodes.get(node.parentId) : undefined;
      (parent?.children ?? roots).push(node);
    }
    function sumHeadcount(node: DepartmentNode): number {
      // 沿树向上汇总已授权的在职人数。仅用于导航的祖先不单独展示人数。
      const total = node.children.reduce((sum, child) => sum + sumHeadcount(child), counts.get(node.id) ?? 0);
      if (employeeScope !== undefined && (!scope || scope.has(node.id))) node.activeEmployeeCount = total;
      return total;
    }
    for (const root of roots) sumHeadcount(root);
    return roots;
  }

  // 要求全组织维护权限，校验父级和树结构后新增部门。
  async createDepartment(access: OrganizationAccess, dto: CreateDepartmentDto) {
    await access.requireAll('org:manage');
    const department: Department = { ...dto, id: randomUUID(), status: 'ACTIVE' };
    await this.validateTree(access.tx, department);
    await access.tx.query('INSERT INTO departments (id, parent_id, name) VALUES (?, ?, ?)',
      [department.id, dto.parentId, dto.name]);
    return department;
  }

  // 更新部门资料或归属，检查树结构、启停约束和重名。
  async updateDepartment(access: OrganizationAccess, id: string, dto: UpdateDepartmentDto) {
    await access.requireAll('org:manage');
    validate(Object.keys(dto).some((key) => dto[key as keyof UpdateDepartmentDto] !== undefined), '至少提供一个修改字段');
    const [current]: Department[] = await access.tx.query(departmentSql + ' WHERE id = ?', [id]);
    if (!current) notFound();
    const department: Department = {
      id, name: dto.name ?? current.name, parentId: dto.parentId === undefined ? current.parentId : dto.parentId,
      status: dto.status ?? current.status,
    };
    if (department.parentId !== current.parentId || department.status !== current.status) {
      await this.validateTree(access.tx, department);
    }
    if (current.status === 'ACTIVE' && department.status === 'INACTIVE') {
      const [child] = await access.tx.query('SELECT id FROM departments WHERE parent_id = ? LIMIT 1', [id]);
      const [employee] = await access.tx.query("SELECT id FROM employees WHERE dept_id = ? AND status = 'ACTIVE' LIMIT 1", [id]);
      if (child || employee) conflict('部门仍有下级部门或在职员工');
    }
    await access.tx.query('UPDATE departments SET parent_id = ?, name = ?, status = ? WHERE id = ?',
      [department.parentId, department.name, department.status, id]);
    return department;
  }

  // 确认父级、状态和层级关系，阻止循环或无效挂载。
  private async validateTree(tx: EntityManager, next: Department) {
    const rows: Department[] = await tx.query(departmentSql);
    const byId = new Map(rows.map((d) => [d.id, d]));
    const parent = next.parentId ? byId.get(next.parentId) : undefined;
    if (next.parentId && !parent) notFound();
    if (next.status === 'ACTIVE' && parent?.status === 'INACTIVE') conflict('在用部门不能隶属停用部门');
    byId.set(next.id, next);
    // 验证移动后每条祖先链，覆盖随部门一起移动的后代。
    for (const department of byId.values()) {
      const seen = new Set<string>();
      let current: Department | undefined = department;
      while (current) {
        if (seen.has(current.id)) conflict('部门不能移动到自身或下级部门');
        seen.add(current.id);
        if (seen.size > 32) conflict('部门层级不能超过 32 层');
        current = current.parentId ? byId.get(current.parentId) : undefined;
      }
    }
  }

  // 查询岗位分页，根据当前员工读取范围返回人数。
  async positions(access: OrganizationAccess, query: ListDto) {
    await access.requirePermission('org:read');
    const page = await new ListFilter(query, ['code', 'name']).page<Position>(access.tx, 'id, code, name, status', 'positions', 'code', query);
    const scope = await access.departmentScope('employee:read');
    const counts = await this.activeEmployeeCounts(access.tx, 'position_id', scope, page.items.map(({ id }) => id));
    return { ...page, items: page.items.map((position) => ({
      ...position, activeEmployeeCount: scope === undefined ? null : counts.get(position.id) ?? 0,
    })) };
  }

  // 按部门或岗位汇总授权范围内在用员工，区分无权限与人数为零。
  private async activeEmployeeCounts(
    tx: EntityManager, groupBy: 'dept_id' | 'position_id', scope: Set<string> | null | undefined, ids?: string[],
  ) {
    if (scope === undefined || scope?.size === 0 || ids?.length === 0) return new Map<string, number>();
    const rows: { id: string; total: string | number }[] = await tx.query(
      `SELECT ${groupBy} AS id,COUNT(*) AS total FROM employees WHERE status='ACTIVE'
       ${scope ? 'AND dept_id IN (?)' : ''} ${ids ? `AND ${groupBy} IN (?)` : ''} GROUP BY ${groupBy}`,
      [...(scope ? [[...scope]] : []), ...(ids ? [ids] : [])],
    );
    return new Map(rows.map(({ id, total }) => [id, Number(total)]));
  }

  // 要求全组织维护权限，为新岗位写入唯一编码。
  async createPosition(access: OrganizationAccess, dto: CreatePositionDto) {
    await access.requireAll('org:manage');
    const id = randomUUID();
    await unique(() => access.tx.query('INSERT INTO positions (id, code, name) VALUES (?, ?, ?)', [id, dto.code, dto.name]), '岗位编码已存在');
    return { ...dto, id, status: 'ACTIVE' as const };
  }

  // 校验岗位维护权限后更新名称或启停状态。
  async updatePosition(access: OrganizationAccess, id: string, dto: UpdatePositionDto) {
    await access.requireAll('org:manage');
    validate(dto.name !== undefined || dto.status !== undefined, '至少提供一个修改字段');
    const [current]: Position[] = await access.tx.query('SELECT id, code, name, status FROM positions WHERE id = ?', [id]);
    if (!current) notFound();
    const position = { ...current, name: dto.name ?? current.name, status: dto.status ?? current.status };
    if (current.status === 'ACTIVE' && position.status === 'INACTIVE') {
      const [employee] = await access.tx.query("SELECT id FROM employees WHERE position_id = ? AND status = 'ACTIVE' LIMIT 1", [id]);
      if (employee) conflict('岗位仍有在职员工');
    }
    await access.tx.query('UPDATE positions SET name = ?, status = ? WHERE id = ?', [position.name, position.status, id]);
    return position;
  }

  // 按员工读取范围筛选目录，返回角色摘要和档案可读标记。
  async employees(access: OrganizationAccess, query: EmployeeListDto) {
    const scope = await access.departments('employee:read');
    const filter = new ListFilter(query, ['employee_no', 'display_name']);
    if (scope) {
      if (scope.size) filter.add(`dept_id IN (${Array.from(scope, () => '?').join(',')})`, ...scope);
      else filter.add('1 = 0');
    }
    if (query.deptId) filter.add('dept_id = ?', query.deptId);
    if (query.positionId) filter.add('position_id = ?', query.positionId);
    const page = await filter.page<Employee>(access.tx, employeeFields, 'employees', sortColumns[query.sort ?? 'employeeNo'], query);
    const profileScope = page.items.length ? await profileReadScope(access, scope) : undefined;
    const ids = page.items.flatMap(({ userId }) => userId ? [userId] : []);
    const roles: (EmployeeRole & { userId: string })[] = ids.length ? await access.tx.query(
      `SELECT g.user_id AS userId, r.code, r.name FROM user_roles g JOIN roles r ON r.id=g.role_id
       WHERE g.user_id IN (?) AND r.status='ACTIVE'
         AND EXISTS (SELECT 1 FROM role_scopes s WHERE s.user_role_id=g.id)
       ORDER BY r.name, r.code`, [ids],
    ) : [];
    const byUser = new Map<string, EmployeeRole[]>();
    for (const { userId, ...role } of roles) {
      const assigned = byUser.get(userId) ?? [];
      assigned.push(role);
      byUser.set(userId, assigned);
    }
    return { ...page, items: page.items.map((employee) => ({
      ...employee, roles: employee.userId ? byUser.get(employee.userId) ?? [] : [],
      canReadTrainingProfile: profileScope === null || (profileScope?.has(employee.deptId) ?? false),
    })) };
  }

  // 按员工当前部门校验单条资料的可见范围。
  async employee(access: OrganizationAccess, id: string) {
    const scope = await access.departments('employee:read');
    const employee = await this.findEmployee(access.tx, id);
    if (scope && !scope.has(employee.deptId)) forbidden();
    return employee;
  }

  // 校验操作者覆盖目标部门、部门岗位在用及工号可用，再原子创建员工和登录账号。
  async createEmployee(access: OrganizationAccess, dto: CreateEmployeeDto, duplicateReason?: string) {
    const scope = await access.departments('employee:manage');
    if (scope && !scope.has(dto.deptId)) forbidden();
    await this.assertActiveAssignment(access.tx, dto.deptId, dto.positionId);
    await requireAvailableEmployeeNo(access.tx, dto.employeeNo, duplicateReason);
    const id = randomUUID();
    await unique(() => access.tx.query(
      'INSERT INTO employees (id, employee_no, display_name, dept_id, position_id) VALUES (?, ?, ?, ?, ?)',
      [id, dto.employeeNo, dto.displayName, dto.deptId, dto.positionId],
    ), '员工工号已存在', duplicateReason);
    const userId = await createEmployeeLogin(access.tx, { id, displayName: dto.displayName });
    return { ...dto, id, status: 'ACTIVE' as const, userId };
  }

  // 校验原部门和目标部门及账号控制条件，按需同步账号状态并撤销会话。
  async updateEmployee(access: OrganizationAccess, id: string, dto: UpdateEmployeeDto) {
    const scope = await access.departments('employee:manage');
    validate(Object.keys(dto).some((key) => dto[key as keyof UpdateEmployeeDto] !== undefined), '至少提供一个修改字段');
    const current = await this.findEmployee(access.tx, id);
    const employee: Employee = {
      ...current, displayName: dto.displayName ?? current.displayName, deptId: dto.deptId ?? current.deptId,
      positionId: dto.positionId ?? current.positionId, status: dto.status ?? current.status,
    };
    if (scope && (!scope.has(current.deptId) || !scope.has(employee.deptId))) forbidden();
    if (employee.status === 'ACTIVE' || dto.deptId !== undefined || dto.positionId !== undefined) {
      await this.assertActiveAssignment(access.tx, employee.deptId, employee.positionId);
    }
    if (employee.userId && current.status !== employee.status) {
      await access.requireAccountControl(employee.userId);
      if (employee.status === 'INACTIVE') await revokeAccountSessions(access.tx, employee.userId);
    }
    await access.tx.query('UPDATE employees SET display_name = ?, dept_id = ?, position_id = ?, status = ? WHERE id = ?',
      [employee.displayName, employee.deptId, employee.positionId, employee.status, id]);
    if (employee.userId && employee.displayName !== current.displayName) {
      await access.tx.query('UPDATE users SET display_name = ? WHERE id = ?', [employee.displayName, employee.userId]);
    }
    return employee;
  }

  // 要求有效系统管理员，检查业务引用和受保护账号后再删除并审计。
  async deleteEmployee(access: OrganizationAccess, id: string, requestId: string) {
    if (!await access.hasSystemAdmin()) forbidden();
    await access.requireAll('employee:manage');
    const employee = await this.findEmployee(access.tx, id);
    if (employee.userId) await access.requireAccountControl(employee.userId);
    try {
      await access.tx.query('DELETE FROM employees WHERE id = ?', [id]);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ER_ROW_IS_REFERENCED_2') {
        conflict('该员工已有培训或导出记录，请改用停用');
      }
      throw error;
    }
    if (employee.userId) {
      await revokeAccountSessions(access.tx, employee.userId);
      // 账号主键仍可能被审批、审计等历史记录引用。
      await access.tx.query("UPDATE users SET status = 'INACTIVE' WHERE id = ?", [employee.userId]);
    }
    await recordAudit(access, requestId, 'DELETE_EMPLOYEE', 'EMPLOYEE', id, { userId: employee.userId });
    return { id };
  }

  // 取得员工基础记录，供有权限的读写流程定位。
  private async findEmployee(tx: EntityManager, id: string) {
    const [employee]: Employee[] = await tx.query(`SELECT ${employeeFields} FROM employees WHERE id = ?`, [id]);
    if (!employee) notFound();
    return employee;
  }

  // 确认员工新分配的部门及岗位均处于在用状态。
  private async assertActiveAssignment(tx: EntityManager, deptId: string, positionId: string) {
    const [dept] = await tx.query('SELECT status FROM departments WHERE id = ?', [deptId]);
    const [position] = await tx.query('SELECT status FROM positions WHERE id = ?', [positionId]);
    if (!dept || !position) notFound();
    if (dept.status !== 'ACTIVE' || position.status !== 'ACTIVE') conflict('请选择在用部门和岗位');
  }
}
