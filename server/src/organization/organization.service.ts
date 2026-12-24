import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { recordAudit } from '../common/audit';
import { EntityManager } from 'typeorm';
import {
  Department, ListFilter, OrganizationAccess, conflict, departmentSql, forbidden, notFound, revokeAccountSessions, unique, validate,
} from './organization-access';
import {
  CreateDepartmentDto, CreateEmployeeDto, CreatePositionDto, EmployeeListDto, ListDto, Status,
  UpdateDepartmentDto, UpdateEmployeeDto, UpdatePositionDto,
} from './organization.dto';

type DepartmentNode = Department & { children: DepartmentNode[] };
type Position = { id: string; code: string; name: string; status: Status };
type Employee = {
  id: string; employeeNo: string; displayName: string; deptId: string; positionId: string; userId: string | null; status: Status;
};

const employeeFields = 'id, employee_no AS employeeNo, display_name AS displayName, dept_id AS deptId, position_id AS positionId, user_id AS userId, status';
const sortColumns = { employeeNo: 'employee_no', displayName: 'display_name', createdAt: 'created_at' } as const;

@Injectable()
export class OrganizationService {
  async tree(access: OrganizationAccess) {
    const departments: Department[] = await access.tx.query(departmentSql + ' ORDER BY name, id');
    const visible = await access.departments('org:read', departments);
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
      if (!visible || visible.has(department.id)) nodes.set(department.id, { ...department, children: [] });
    }
    const roots: DepartmentNode[] = [];
    for (const node of nodes.values()) {
      const parent = node.parentId ? nodes.get(node.parentId) : undefined;
      (parent?.children ?? roots).push(node);
    }
    return roots;
  }

  async createDepartment(access: OrganizationAccess, dto: CreateDepartmentDto) {
    await access.requireAll('org:manage');
    const department: Department = { ...dto, id: randomUUID(), status: 'ACTIVE' };
    await this.validateTree(access.tx, department);
    await access.tx.query('INSERT INTO departments (id, parent_id, name) VALUES (?, ?, ?)',
      [department.id, dto.parentId, dto.name]);
    return department;
  }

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

  async positions(access: OrganizationAccess, query: ListDto) {
    await access.scopes('org:read');
    return new ListFilter(query, ['code', 'name']).page<Position>(access.tx, 'id, code, name, status', 'positions', 'code', query);
  }

  async createPosition(access: OrganizationAccess, dto: CreatePositionDto) {
    await access.requireAll('org:manage');
    const id = randomUUID();
    await unique(() => access.tx.query('INSERT INTO positions (id, code, name) VALUES (?, ?, ?)', [id, dto.code, dto.name]), '岗位编码已存在');
    return { ...dto, id, status: 'ACTIVE' as const };
  }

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

  async employees(access: OrganizationAccess, query: EmployeeListDto) {
    const scope = await access.departments('employee:read');
    const filter = new ListFilter(query, ['employee_no', 'display_name']);
    if (scope) {
      if (scope.size) filter.add(`dept_id IN (${Array.from(scope, () => '?').join(',')})`, ...scope);
      else filter.add('1 = 0');
    }
    if (query.deptId) filter.add('dept_id = ?', query.deptId);
    if (query.positionId) filter.add('position_id = ?', query.positionId);
    return filter.page<Employee>(access.tx, employeeFields, 'employees', sortColumns[query.sort ?? 'employeeNo'], query);
  }

  async employee(access: OrganizationAccess, id: string) {
    const scope = await access.departments('employee:read');
    const employee = await this.findEmployee(access.tx, id);
    if (scope && !scope.has(employee.deptId)) forbidden();
    return employee;
  }

  async createEmployee(access: OrganizationAccess, dto: CreateEmployeeDto, duplicateReason?: string) {
    const scope = await access.departments('employee:manage');
    if (scope && !scope.has(dto.deptId)) forbidden();
    await this.assertActiveAssignment(access.tx, dto.deptId, dto.positionId);
    const id = randomUUID();
    await unique(() => access.tx.query(
      'INSERT INTO employees (id, employee_no, display_name, dept_id, position_id) VALUES (?, ?, ?, ?, ?)',
      [id, dto.employeeNo, dto.displayName, dto.deptId, dto.positionId],
    ), '员工工号已存在', duplicateReason);
    return { ...dto, id, status: 'ACTIVE' as const, userId: null };
  }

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
    return employee;
  }

  async bind(access: OrganizationAccess, id: string, userId: string | null, requestId: string) {
    if (!await access.hasSystemAdmin()) forbidden();
    await access.requireAll('employee:bind');
    await access.requireAll('employee:manage');
    const employee = await this.findEmployee(access.tx, id);
    if (employee.userId === userId) return employee;
    if (employee.userId) await access.requireAccountControl(employee.userId);
    if (userId) {
      if (employee.status !== 'ACTIVE') conflict('停用员工不能绑定新账号');
      const [account]: { status: Status }[] = await access.tx.query('SELECT status FROM users WHERE id = ? FOR UPDATE', [userId]);
      if (!account) notFound();
      if (account.status !== 'ACTIVE') conflict('只能绑定在用账号');
      await access.requireAccountControl(userId);
    }
    await unique(() => access.tx.query('UPDATE employees SET user_id = ? WHERE id = ?', [userId, id]), '账号已绑定其他员工');
    await recordAudit(access, requestId, 'BIND_EMPLOYEE_ACCOUNT', 'EMPLOYEE', id, { fromUserId: employee.userId, toUserId: userId });
    return { ...employee, userId };
  }

  private async findEmployee(tx: EntityManager, id: string) {
    const [employee]: Employee[] = await tx.query(`SELECT ${employeeFields} FROM employees WHERE id = ?`, [id]);
    if (!employee) notFound();
    return employee;
  }

  private async assertActiveAssignment(tx: EntityManager, deptId: string, positionId: string) {
    const [dept] = await tx.query('SELECT status FROM departments WHERE id = ?', [deptId]);
    const [position] = await tx.query('SELECT status FROM positions WHERE id = ?', [positionId]);
    if (!dept || !position) notFound();
    if (dept.status !== 'ACTIVE' || position.status !== 'ACTIVE') conflict('请选择在用部门和岗位');
  }
}
