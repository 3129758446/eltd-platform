// 组织权限与事务的公共入口。OrganizationTransactions 验证操作者并开启事务，OrganizationAccess 计算功能权限及部门范围，ListFilter 复用查询条件。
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

// 返回统一的权限拒绝错误。
export function forbidden(): never {
  throw apiError(403, 'FORBIDDEN', '没有该操作或数据范围的权限');
}

// 返回统一的记录不可见或不存在错误。
export function notFound(): never {
  throw apiError(404, 'NOT_FOUND', '记录不存在');
}

// 将业务状态或并发冲突映射为统一的 409 响应。
export function conflict(message: string, reason = 'STATE_CONFLICT'): never {
  throw apiError(409, reason, message, 40902);
}

// 识别绑定系统管理员角色的受保护账号。
export async function isBootstrapAdmin(tx: EntityManager, userId: string) {
  const [role] = await tx.query(
    "SELECT r.id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.code = 'admin'",
    [userId],
  );
  return Boolean(role);
}

// 在 DTO 通过后断言业务条件，失败时返回可读的校验信息。
export function validate(condition: unknown, message: string): asserts condition {
  if (!condition) throw apiError(422, 'VALIDATION_FAILED', message);
}

// 将 MySQL 唯一键冲突翻译成业务错误，其他异常继续向上抛出。
export async function unique<T>(operation: () => Promise<T>, message: string, reason = 'STATE_CONFLICT') {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ER_DUP_ENTRY') throw apiError(409, reason, message, 40902);
    throw error;
  }
}

// 展开指定部门及全部下级部门，使用集合防止重复访问。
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

  // 读取当前操作者对指定权限码的有效角色及显式授权范围。
  private permissionGrants(permissions: string[]): Promise<(PermissionGrant & { permissionCode: string; departmentId: string | null })[]> {
    return this.tx.query(
      `SELECT r.code AS roleCode, p.code AS permissionCode, s.scope_type AS scopeType, s.department_id AS departmentId
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id AND r.status = 'ACTIVE'
       JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id
       JOIN role_scopes s ON s.user_role_id = ur.id
       WHERE ur.user_id = ? AND p.code IN (?)`, [this.actorId, permissions],
    );
  }

  // 要求当前账号拥有功能权限，具体数据范围可以继续由业务方法收窄。
  async requirePermission(permission: string) {
    if (!(await this.permissionGrants([permission])).length) forbidden();
  }

  // 要求某项权限具有全组织有效范围。
  async requireAll(permission: string) {
    if (!await this.hasAll(permission)) forbidden();
  }

  // 检查任意有效授权是否覆盖全组织。
  async hasAll(permission: string) {
    return (await this.permissionGrants([permission])).some((grant) => effectiveScopeType(grant) === 'ALL');
  }

  // 汇总目标账号已绑定角色的权限，用于管理与转授权检查。
  async userPermissions(userId: string) {
    const rows: { code: string }[] = await this.tx.query(
      `SELECT DISTINCT p.code FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id WHERE ur.user_id = ?`, [userId],
    );
    return rows.map(({ code }) => code);
  }

  // 检查操作者是否具有有效的系统管理员身份。
  async hasSystemAdmin() {
    const [row] = await this.tx.query(`SELECT u.id FROM users u WHERE u.id = ? AND ${adminIdentity}`, [this.actorId]);
    return Boolean(row);
  }

  // 要求操作者以显式全组织范围拥有要分配的全部权限。
  async requireDelegable(permissionCodes: string[]) {
    if (!permissionCodes.length) return;
    // 转授权仍须拥有显式的全组织授权。
    const grants = await this.permissionGrants(permissionCodes);
    const delegable = new Set(grants.filter(({ scopeType }) => scopeType === 'ALL').map(({ permissionCode }) => permissionCode));
    if (permissionCodes.some((code) => !delegable.has(code))) forbidden();
  }

  // 保护自身和系统管理员账号，并核对操作者能否管理目标账号已有权限。
  async requireAccountControl(userId: string) {
    if (userId === this.actorId || await isBootstrapAdmin(this.tx, userId)) forbidden();
    const permissions = await this.userPermissions(userId);
    if (permissions.length) await this.requireAll('system:users');
    await this.requireDelegable(permissions);
  }

  // 读取该权限的有效部门，未取得权限时拒绝操作。
  async departments(permission: string, tree?: Department[]) {
    const scope = await this.departmentScope(permission, tree);
    if (scope === undefined) forbidden();
    return scope;
  }

  // 计算同时满足两项权限的部门交集。
  async sharedDepartments(first: string, second: string) {
    const [left, right] = await Promise.all([this.departments(first), this.departments(second)]);
    return left === null ? right : right === null ? left : new Set([...left].filter((id) => right.has(id)));
  }

  // 把权限授权转换为未授权、全组织或具体部门集合。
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

  // 追加服务端定义的查询条件和对应参数。
  add(predicate: string, ...values: (string | number | Date)[]) {
    this.predicates.push(predicate);
    this.values.push(...values);
  }

  // 用与列表一致的过滤条件统计结果总数。
  async count(tx: EntityManager, table: string) {
    const [{ total }] = await tx.query(`SELECT COUNT(*) AS total FROM ${table}${this.where()}`, this.values);
    return Number(total);
  }

  private where() {
    return this.predicates.length ? ' WHERE ' + this.predicates.join(' AND ') : '';
  }

  // 在同一事务内返回分页数据和总数，并使用稳定排序。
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

// 更新授权版本并撤销账号的活跃续期会话。
export async function revokeAccountSessions(tx: EntityManager, userId: string) {
  await tx.query('UPDATE users SET authz_revision = authz_revision + 1 WHERE id = ?', [userId]);
  await tx.query("UPDATE refresh_tokens SET status = 'REVOKED', revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND status = 'ACTIVE'", [userId]);
}
