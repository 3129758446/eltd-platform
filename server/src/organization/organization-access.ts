import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { adminIdentity } from '../auth/admin-identity';
import { apiError } from '../auth/auth.errors';
import { EltdAuthService } from '../auth/auth.service';
import { EltdDatabaseService } from '../database/eltd-database.service';
import { ListDto, Status } from './organization.dto';
import { effectiveScopeType, PermissionGrant } from './system-roles';

export interface Department {
  id: string;
  parentId: string | null;
  name: string;
  status: Status;
}

export const departmentSql = 'SELECT id, parent_id AS parentId, name, status FROM departments';
export const jobReadPermission = 'job:read';

export function forbidden(): never {
  throw apiError(403, 'FORBIDDEN', '没有该操作或数据范围的权限');
}

export function notFound(): never {
  throw apiError(404, 'NOT_FOUND', '记录不存在');
}

export function conflict(message: string, reason = 'STATE_CONFLICT'): never {
  throw apiError(409, reason, message, 40902);
}

export async function isBootstrapAdmin(tx: EntityManager, userId: string) {
  const [role] = await tx.query(
    "SELECT r.id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.code = 'admin'",
    [userId],
  );
  return Boolean(role);
}

export function validate(condition: unknown, message: string): asserts condition {
  if (!condition) throw apiError(422, 'VALIDATION_FAILED', message);
}

export async function unique<T>(operation: () => Promise<T>, message: string, reason = 'STATE_CONFLICT') {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ER_DUP_ENTRY') throw apiError(409, reason, message, 40902);
    throw error;
  }
}

export function descendants(departments: Department[], root: string) {
  const children = new Map<string, string[]>();
  for (const { id, parentId } of departments) {
    if (!parentId) continue;
    const siblings = children.get(parentId);
    if (siblings) siblings.push(id);
    else children.set(parentId, [id]);
  }
  const found = new Set<string>();
  const stack = [root];
  while (stack.length) {
    const id = stack.pop()!;
    if (found.has(id)) continue;
    found.add(id);
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return found;
}

export class OrganizationAccess {
  constructor(readonly tx: EntityManager, readonly actorId: string) {}

  private permissionGrants(permissions: string[]): Promise<(PermissionGrant & { permissionCode: string; departmentId: string | null })[]> {
    return this.tx.query(
      `SELECT r.code AS roleCode, p.code AS permissionCode, s.scope_type AS scopeType, s.department_id AS departmentId
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id AND r.status = 'ACTIVE'
       JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id
       JOIN role_scopes s ON s.user_role_id = ur.id
       WHERE ur.user_id = ? AND p.code IN (?)`, [this.actorId, permissions],
    );
  }

  async requirePermission(permission: string) {
    if (!(await this.permissionGrants([permission])).length) forbidden();
  }

  async requireAll(permission: string) {
    if (!await this.hasAll(permission)) forbidden();
  }

  async hasAll(permission: string) {
    return (await this.permissionGrants([permission])).some((grant) => effectiveScopeType(grant) === 'ALL');
  }

  async userPermissions(userId: string) {
    const rows: { code: string }[] = await this.tx.query(
      `SELECT DISTINCT p.code FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id WHERE ur.user_id = ?`, [userId],
    );
    return rows.map(({ code }) => code);
  }

  async hasSystemAdmin() {
    const [row] = await this.tx.query(`SELECT u.id FROM users u WHERE u.id = ? AND ${adminIdentity}`, [this.actorId]);
    return Boolean(row);
  }

  async requireDelegable(permissionCodes: string[]) {
    if (!permissionCodes.length) return;
    // 转授权仍须拥有显式的全组织授权。
    const grants = await this.permissionGrants(permissionCodes);
    const delegable = new Set(grants.filter(({ scopeType }) => scopeType === 'ALL').map(({ permissionCode }) => permissionCode));
    if (permissionCodes.some((code) => !delegable.has(code))) forbidden();
  }

  async requireAccountControl(userId: string) {
    if (userId === this.actorId || await isBootstrapAdmin(this.tx, userId)) forbidden();
    const permissions = await this.userPermissions(userId);
    if (permissions.length) await this.requireAll('system:users');
    await this.requireDelegable(permissions);
  }

  async departments(permission: string, tree?: Department[]) {
    const scope = await this.departmentScope(permission, tree);
    if (scope === undefined) forbidden();
    return scope;
  }

  async sharedDepartments(first: string, second: string) {
    const [left, right] = await Promise.all([this.departments(first), this.departments(second)]);
    return left === null ? right : right === null ? left : new Set([...left].filter((id) => right.has(id)));
  }

  async departmentScope(permission: string, tree?: Department[]) {
    // 未获授、全组织、指定部门分别用 undefined、null 和集合表示。空集合表示有权限码但没有可见部门。
    const grants = await this.permissionGrants([permission]);
    if (!grants.length) return undefined;
    if (grants.some((grant) => effectiveScopeType(grant) === 'ALL')) return null;
    const departments: Department[] = tree ?? await this.tx.query(departmentSql);
    const ids = new Set<string>();
    for (const { scopeType, departmentId } of grants) {
      if (!departmentId) continue;
      if (scopeType === 'DEPARTMENT') ids.add(departmentId);
      else for (const id of descendants(departments, departmentId)) ids.add(id);
    }
    return ids;
  }
}

@Injectable()
export class OrganizationTransactions {
  constructor(private readonly database: EltdDatabaseService, private readonly auth: EltdAuthService) {}

  // 写入先鉴权，再在组织写锁内重验账号，保证业务校验与写入使用同一个事务。
  async run<T>(authorization: string | undefined, write: boolean, action: (access: OrganizationAccess) => Promise<T>) {
    const db = await this.database.initialize();
    if (write) await this.auth.authenticatedUserId(authorization, db.manager);
    return db.transaction(write ? 'READ COMMITTED' : 'REPEATABLE READ', async (tx) => {
      if (write) await tx.query('SELECT id FROM organization_write_lock WHERE id = 1 FOR UPDATE');
      const actorId = await this.auth.authenticatedUserId(authorization, tx);
      return action(new OrganizationAccess(tx, actorId));
    });
  }
}

export class ListFilter {
  private readonly predicates: string[] = [];
  private readonly values: (string | number | Date)[] = [];

  constructor(query: ListDto, keywordColumns: string[]) {
    if (query.status) this.add('status = ?', query.status);
    if (query.keyword) this.add(
      '(' + keywordColumns.map((column) => `LOCATE(?, ${column}) > 0`).join(' OR ') + ')',
      ...keywordColumns.map(() => query.keyword!),
    );
  }

  add(predicate: string, ...values: (string | number | Date)[]) {
    this.predicates.push(predicate);
    this.values.push(...values);
  }

  async count(tx: EntityManager, table: string) {
    const [{ total }] = await tx.query(`SELECT COUNT(*) AS total FROM ${table}${this.where()}`, this.values);
    return Number(total);
  }

  private where() {
    return this.predicates.length ? ' WHERE ' + this.predicates.join(' AND ') : '';
  }

  async page<T>(tx: EntityManager, fields: string, table: string, order: string, query: ListDto,
    selectValues: (string | number | Date)[] = []) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const [total, items] = await Promise.all([
      this.count(tx, table),
      tx.query(`SELECT ${fields} FROM ${table}${this.where()} ORDER BY ${order}, id LIMIT ? OFFSET ?`,
        [...selectValues, ...this.values, pageSize, (page - 1) * pageSize]),
    ]);
    return { items: items as T[], total, page, pageSize };
  }
}

export async function revokeAccountSessions(tx: EntityManager, userId: string) {
  await tx.query('UPDATE users SET authz_revision = authz_revision + 1 WHERE id = ?', [userId]);
  await tx.query("UPDATE refresh_tokens SET status = 'REVOKED', revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND status = 'ACTIVE'", [userId]);
}
