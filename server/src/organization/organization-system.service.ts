// 维护角色权限字典、账号授权及审计查询。系统预置角色受保护，自定义角色与目标账号授权都校验转授范围。
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { ListFilter, OrganizationAccess, conflict, forbidden, isBootstrapAdmin, notFound, unique, validate } from './organization-access';
import { AuditListDto, CreateRoleDto, ListDto, RoleGrantsDto, ScopeDto, Status, UpdateRoleDto } from './organization.dto';
import { isSystemRole } from './system-roles';

type Role = { id: string; code: string; name: string; status: Status };
type Permission = { id: string; code: string; name: string };
const roleFields = 'id, code, name, status';
const sharedWrites = ['resource:category:manage', 'resource:course:manage', 'resource:course:publish',
  'training:template:manage', 'training:template:publish'];
const sharedRolePermissions = new Set([...sharedWrites, 'workspace:admin', 'resource:read', 'training:template:read']);

// 校验共享业务权限的组合约束。
function validateSharedRole(permissions: string[]) {
  if (permissions.some((code) => sharedWrites.includes(code))) {
    validate(permissions.every((code) => sharedRolePermissions.has(code)), '共享课程与模板维护权限须放在独立角色中');
  }
}

@Injectable()
export class OrganizationSystemService {
  // 要求全组织审计读取权限，按操作者、动作、资源及时间分页查询。
  async auditLogs(access: OrganizationAccess, query: AuditListDto) {
    await access.requireAll('system:audit:read');
    const filter = new ListFilter(query, []);
    if (query.action) filter.add('action = ?', query.action);
    if (query.actorId) filter.add('actor_id = ?', query.actorId);
    if (query.resourceType) filter.add('resource_type = ?', query.resourceType);
    if (query.resourceId) filter.add('resource_id = ?', query.resourceId);
    const from = query.from ? Date.parse(query.from) : undefined;
    const to = query.to ? Date.parse(query.to) : undefined;
    validate((from === undefined || Number.isFinite(from)) && (to === undefined || Number.isFinite(to))
      && (from === undefined || to === undefined || from <= to), '审计时间范围无效');
    if (from !== undefined) filter.add('created_at >= ?', new Date(from).toISOString().slice(0, 23).replace('T', ' '));
    if (to !== undefined) filter.add('created_at <= ?', new Date(to).toISOString().slice(0, 23).replace('T', ' '));
    return filter.page(access.tx,
      'id, actor_id AS actorId, action, resource_type AS resourceType, resource_id AS resourceId, request_id AS requestId, created_at AS createdAt',
      'audit_logs', 'created_at DESC', query);
  }

  // 读取可管理角色及各自包含的权限码。
  async roles(access: OrganizationAccess, query: ListDto) {
    await access.requireAll('system:roles');
    const results = await new ListFilter(query, ['code', 'name']).page<Role>(access.tx, roleFields, 'roles', 'code', query);
    const byRole = await this.rolePermissions(access.tx, results.items.map(({ id }) => id));
    return { ...results, items: results.items.map((role) => ({
      ...role, system: isSystemRole(role.code), permissionCodes: byRole.get(role.id) ?? [],
    })) };
  }

  // 在角色维护授权下读取权限字典。
  async permissions(access: OrganizationAccess) {
    await access.requireAll('system:roles');
    return access.tx.query('SELECT code, name FROM permissions ORDER BY code');
  }

  // 校验角色编码及可转授的权限后创建自定义角色并记审计。
  async createRole(access: OrganizationAccess, dto: CreateRoleDto, requestId: string) {
    await access.requireAll('system:roles');
    const { code, name, permissionCodes } = dto;
    if (isSystemRole(code)) conflict('该编码保留给系统预置角色');
    const permissionIds = await this.resolvePermissions(access, permissionCodes);
    const id = randomUUID();
    await unique(() => access.tx.query('INSERT INTO roles (id, code, name) VALUES (?, ?, ?)', [id, code, name]), '角色编码已存在');
    await this.replacePermissions(access.tx, id, permissionIds);
    await recordAudit(access, requestId, 'CREATE_ROLE', 'ROLE', id, { permissionCodes });
    return { id, code, name, status: 'ACTIVE' as const, system: false, permissionCodes };
  }

  // 保护系统角色，仅允许符合转授边界的自定义角色更新。
  async updateRole(access: OrganizationAccess, id: string, dto: UpdateRoleDto, requestId: string) {
    await access.requireAll('system:roles');
    validate(dto.name !== undefined || dto.status !== undefined || dto.permissionCodes !== undefined, '至少提供一个修改字段');
    const role = await this.findRole(access.tx, id);
    if (isSystemRole(role.code)) forbidden();
    const currentPermissions = (await this.rolePermissions(access.tx, [id])).get(id) ?? [];
    await access.requireDelegable(currentPermissions);
    if (dto.permissionCodes) {
      await this.replacePermissions(access.tx, id, await this.resolvePermissions(access, dto.permissionCodes));
    }
    const updated = { ...role, name: dto.name ?? role.name, status: dto.status ?? role.status };
    await access.tx.query('UPDATE roles SET name = ?, status = ?, authz_revision = authz_revision + 1 WHERE id = ?',
      [updated.name, updated.status, id]);
    await recordAudit(access, requestId, 'UPDATE_ROLE', 'ROLE', id, {
      fromStatus: role.status, toStatus: updated.status,
      beforePermissionCodes: currentPermissions, afterPermissionCodes: dto.permissionCodes ?? currentPermissions,
    });
    return { ...updated, system: false, permissionCodes: dto.permissionCodes ?? currentPermissions };
  }

  // 读取指定账号当前角色范围与授权修订。
  async grants(access: OrganizationAccess, id: string) {
    await access.requireAll('system:roles');
    const [{ revision } = {}]: { revision?: number }[] = await access.tx.query(
      'SELECT authz_revision AS revision FROM users WHERE id = ?', [id],
    );
    if (revision === undefined) notFound();
    const rows: (ScopeDto & { roleId: string })[] = await access.tx.query(
      `SELECT ur.role_id AS roleId, s.scope_type AS scopeType, s.department_id AS departmentId
       FROM user_roles ur JOIN role_scopes s ON s.user_role_id = ur.id
       WHERE ur.user_id = ? ORDER BY ur.role_id, s.scope_type, s.department_id`, [id],
    );
    const grants = new Map<string, ScopeDto[]>();
    for (const { roleId, ...scope } of rows) {
      const current = grants.get(roleId);
      if (current) current.push(scope);
      else grants.set(roleId, [scope]);
    }
    return { revision, grants: [...grants].map(([roleId, scopes]) => ({ roleId, scopes })) };
  }

  // 校验修订、角色、范围和操作者转授权限，整组替换并记录审计。
  async replaceGrants(access: OrganizationAccess, id: string, dto: RoleGrantsDto, requestId: string) {
    await access.requireAll('system:roles');
    if (id === access.actorId || await isBootstrapAdmin(access.tx, id)) forbidden();
    const [user] = await access.tx.query('SELECT id FROM users WHERE id = ?', [id]);
    if (!user) notFound();
    await access.requireDelegable(await access.userPermissions(id));
    const roleIds = dto.grants.map(({ roleId }) => roleId);
    validate(new Set(roleIds).size === roleIds.length, '同一角色只能提交一次');
    const permissions = await this.rolePermissions(access.tx, roleIds);

    for (const { roleId, scopes } of dto.grants) {
      const role = await this.findRole(access.tx, roleId);
      if (role.code === 'admin') forbidden();
      if (role.status !== 'ACTIVE') conflict('只能授予在用角色');
      const roleCodes = permissions.get(roleId) ?? [];
      await access.requireDelegable(roleCodes);
      if (scopes.some(({ scopeType }) => scopeType === 'ALL')) validateSharedRole(roleCodes);
      const keys = new Set<string>();
      for (const scope of scopes) {
        validate((scope.scopeType === 'ALL') === (scope.departmentId === null), '范围类型与部门不匹配');
        const key = `${scope.scopeType}:${scope.departmentId ?? ''}`;
        validate(!keys.has(key), '同一角色不能包含重复范围');
        keys.add(key);
        if (scope.departmentId) {
          const [row] = await access.tx.query('SELECT id FROM departments WHERE id = ?', [scope.departmentId]);
          if (!row) notFound();
        }
      }
    }
    await recordAudit(access, requestId, 'REPLACE_ROLE_GRANTS', 'USER', id, { revision: dto.revision + 1, grants: dto.grants });
    const result: { affectedRows: number } = await access.tx.query(
      'UPDATE users SET authz_revision = authz_revision + 1 WHERE id = ? AND authz_revision = ?', [id, dto.revision],
    );
    if (result.affectedRows !== 1) {
      throw apiError(409, 'VERSION_CONFLICT', '账号授权版本已变化，请重新打开授权表单');
    }
    await access.tx.query('DELETE FROM user_roles WHERE user_id = ?', [id]);
    for (const { roleId, scopes } of dto.grants) {
      const grantId = randomUUID();
      await access.tx.query('INSERT INTO user_roles (id, user_id, role_id) VALUES (?, ?, ?)', [grantId, id, roleId]);
      await access.tx.query('INSERT INTO role_scopes (id, user_role_id, scope_type, department_id) VALUES ?',
        [scopes.map(({ scopeType, departmentId }) => [randomUUID(), grantId, scopeType, departmentId])]);
    }
    return { revision: dto.revision + 1, grants: dto.grants };
  }

  private async findRole(tx: EntityManager, id: string) {
    const [role]: Role[] = await tx.query(`SELECT ${roleFields} FROM roles WHERE id = ?`, [id]);
    if (!role) notFound();
    return role;
  }

  // 把允许分配的权限码解析为数据库 ID。
  private async resolvePermissions(access: OrganizationAccess, codes: string[]) {
    if (codes.includes('analytics:export:manage')) forbidden();
    validateSharedRole(codes);
    await access.requireDelegable(codes);
    if (!codes.length) return [];
    const rows: Permission[] = await access.tx.query('SELECT id, code, name FROM permissions WHERE code IN (?)', [codes]);
    validate(rows.length === codes.length && rows.every(({ code }) => codes.includes(code)), '权限编码无效');
    return rows.map(({ id }) => id);
  }

  // 批量读取多个角色的权限码，用于列表和转授检查。
  private async rolePermissions(tx: EntityManager, roleIds: string[]) {
    const result = new Map<string, string[]>();
    if (!roleIds.length) return result;
    const rows: { roleId: string; code: string }[] = await tx.query(
      'SELECT rp.role_id AS roleId, p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id IN (?) ORDER BY p.code',
      [roleIds],
    );
    for (const { roleId, code } of rows) {
      const current = result.get(roleId);
      if (current) current.push(code);
      else result.set(roleId, [code]);
    }
    return result;
  }

  // 在调用方事务内替换自定义角色的权限关联。
  private async replacePermissions(tx: EntityManager, roleId: string, permissionIds: string[]) {
    await tx.query('DELETE FROM role_permissions WHERE role_id = ?', [roleId]);
    if (permissionIds.length) await tx.query('INSERT INTO role_permissions (role_id, permission_id) VALUES ?',
      [permissionIds.map((permissionId) => [roleId, permissionId])]);
  }
}
