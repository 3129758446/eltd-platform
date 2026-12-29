// 实现登录身份、访问令牌验证、续期轮换、登出及个人改密。组织与业务授权通过当前账号和事务交给各业务层。
import { Inject, Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { EntityManager } from 'typeorm';
import { EltdDatabaseService } from '../database/eltd-database.service';
import { effectiveScopeType, PermissionGrant } from '../organization/system-roles';
import { ACCESS_TTL, ELTD_AUTH_CONFIG, EltdAuthConfig, REFRESH_TTL_MS } from './auth.config';
import { apiError } from './auth.errors';
import { adminIdentity, usableAccount } from './admin-identity';
import { digest, hashPassword, matchesLoginPassword } from './password';

interface Account {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  status: 'ACTIVE' | 'INACTIVE';
  authz_revision: number;
  employeeNo?: string;
}

interface RefreshRow {
  id: string;
  user_id: string;
  family_id: string;
  status: 'ACTIVE' | 'ROTATED' | 'REVOKED';
  expires_at: Date;
}

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const accessIssuer = 'eltd';
const accessAudience = 'eltd-api';

@Injectable()
export class EltdAuthService {
  constructor(
    private readonly database: EltdDatabaseService,
    @Inject(ELTD_AUTH_CONFIG) private readonly config: EltdAuthConfig,
  ) {}

  // 验证工号或管理员身份和密码，持账号锁复查状态后建立新会话。
  async login(identifier: string, password: string) {
    const db = await this.database.initialize();
    const candidate = await this.findLogin(db.manager, identifier);
    const matches = await matchesLoginPassword(password, candidate?.password_hash, candidate?.employeeNo);
    if (!candidate || !matches || candidate.status !== 'ACTIVE') {
      throw apiError(401, 'UNAUTHENTICATED', '工号、管理员用户名或密码错误');
    }

    const session = await db.transaction(async (tx) => {
      const account = await this.lockAccount(tx, candidate.id);
      if (!account || account.status !== 'ACTIVE' || account.password_hash !== candidate.password_hash
        || (await this.findLogin(tx, identifier))?.id !== account.id) return null;
      const familyId = randomUUID();
      const now = new Date();
      const expiresAt = new Date(now.getTime() + REFRESH_TTL_MS);
      const refresh = await this.createRefresh(tx, account.id, familyId, now, expiresAt);
      return this.session(tx, account, familyId, refresh.token, expiresAt);
    });
    if (!session) throw apiError(401, 'UNAUTHENTICATED', '账号状态已变化，请重新登录');
    return session;
  }

  // 持锁轮换刷新会话。检测到旧令牌被重用时，撤销所属会话族。
  async refresh(token: string, expectedUserId?: string) {
    const db = await this.database.initialize();
    const tokenHash = tokenPattern.test(token) ? digest(token) : null;
    const [reference]: Pick<RefreshRow, 'user_id'>[] = tokenHash
      ? await db.query('SELECT user_id FROM refresh_tokens WHERE token_hash = ?', [tokenHash]) : [];
    if (!reference) throw apiError(401, 'SESSION_REVOKED', '请重新登录');
    this.requireExpectedUser(reference.user_id, expectedUserId);

    const result = await db.transaction(async (tx) => {
      // 认证写入按账号行串行化，轮换、登出及改密使用相同锁顺序。
      const account = await this.lockAccount(tx, reference.user_id);
      const [current]: RefreshRow[] = await tx.query(
        'SELECT * FROM refresh_tokens WHERE token_hash = ? FOR UPDATE', [tokenHash],
      );
      if (!account || !current) return null;
      const now = new Date();
      if (current.status === 'ROTATED' || account.status !== 'ACTIVE' || !await this.canSignIn(tx, account.id)) {
        await this.revokeFamily(tx, current.family_id, now);
        return null;
      }
      if (current.status !== 'ACTIVE' || current.expires_at <= now) return null;
      const next = await this.createRefresh(tx, account.id, current.family_id, now, current.expires_at);
      await tx.query("UPDATE refresh_tokens SET status = 'ROTATED', replaced_by_id = ? WHERE id = ?", [next.id, current.id]);
      return this.session(tx, account, current.family_id, next.token, current.expires_at);
    });
    if (!result) throw apiError(401, 'SESSION_REVOKED', '请重新登录');
    return result;
  }

  // 校验续期凭据的账号归属，并撤销当前会话族。
  async logout(token: string, expectedUserId?: string) {
    if (!tokenPattern.test(token)) return;
    const db = await this.database.initialize();
    const [current]: RefreshRow[] = await db.query('SELECT * FROM refresh_tokens WHERE token_hash = ?', [digest(token)]);
    if (!current) return;
    this.requireExpectedUser(current.user_id, expectedUserId);
    await db.transaction(async (tx) => {
      await this.lockAccount(tx, current.user_id);
      await this.revokeFamily(tx, current.family_id, new Date());
    });
  }

  // 核对标签页绑定的账号，避免将共享 Cookie 对应的其他身份用于本次操作。
  private requireExpectedUser(actualUserId: string, expectedUserId?: string) {
    if (expectedUserId !== undefined && actualUserId !== expectedUserId) {
      throw apiError(401, 'SESSION_CHANGED', '浏览器账号已切换，请重新登录');
    }
  }

  // 读取当前有效会话的公开身份和权限快照。
  async me(authorization?: string, manager?: EntityManager) {
    const actor = this.accessClaims(authorization);
    const tx = manager ?? (await this.database.initialize()).manager;
    return this.publicUser(tx, await this.activeAccount(actor, tx));
  }

  // 验证访问令牌和活跃会话，返回事务里的实际操作者 ID。
  async authenticatedUserId(authorization: string | undefined, manager: EntityManager) {
    return (await this.activeAccount(this.accessClaims(authorization), manager)).id;
  }

  // 核对账号状态、登录资格和会话族是否仍可用。
  private async activeAccount(actor: { userId: string; familyId: string }, tx: EntityManager) {
    const [account]: Account[] = await tx.query(
      `SELECT u.* FROM users u
       WHERE u.id = ? AND ${usableAccount}
       AND EXISTS (SELECT 1 FROM refresh_tokens t WHERE t.user_id = u.id AND t.family_id = ?
                   AND t.status = 'ACTIVE' AND t.expires_at > UTC_TIMESTAMP(3))`,
      [actor.userId, actor.familyId],
    );
    if (!account) throw apiError(401, 'SESSION_REVOKED', '请重新登录');
    return account;
  }

  // 核对旧密码后更新凭据并撤销该账号的活跃会话，同时判断请求 Cookie 是否属于该账号。
  async changePassword(authorization: string | undefined, oldPassword: string, newPassword: string, refreshToken: string) {
    const actor = this.accessClaims(authorization);
    const db = await this.database.initialize();
    const passwordHash = await hashPassword(newPassword);
    return db.transaction(async (tx) => {
      const account = await this.lockAccount(tx, actor.userId);
      const [session]: { id: string }[] = await tx.query(
        "SELECT id FROM refresh_tokens WHERE user_id = ? AND family_id = ? AND status = 'ACTIVE' AND expires_at > UTC_TIMESTAMP(3)",
        [actor.userId, actor.familyId],
      );
      if (!account || account.status !== 'ACTIVE' || !session || !await this.canSignIn(tx, actor.userId)) {
        throw apiError(401, 'SESSION_REVOKED', '请重新登录');
      }
      const [employee]: { employeeNo: string }[] = await tx.query(
        "SELECT employee_no AS employeeNo FROM employees WHERE user_id = ? AND status = 'ACTIVE'", [actor.userId],
      );
      if (!await matchesLoginPassword(oldPassword, account.password_hash, employee?.employeeNo)) {
        throw apiError(422, 'VALIDATION_FAILED', '原密码不正确');
      }
      await tx.query('UPDATE users SET password_hash = ?, authz_revision = authz_revision + 1 WHERE id = ?', [passwordHash, account.id]);
      await tx.query("UPDATE refresh_tokens SET status = 'REVOKED', revoked_at = ? WHERE user_id = ? AND status = 'ACTIVE'", [new Date(), account.id]);
      if (!tokenPattern.test(refreshToken)) return false;
      const [ownedCookie] = await tx.query('SELECT id FROM refresh_tokens WHERE user_id = ? AND token_hash = ?', [account.id, digest(refreshToken)]);
      return Boolean(ownedCookie);
    });
  }

  // 验证 Bearer 访问令牌的签名和限定声明，解析账号和会话族。
  private accessClaims(authorization?: string) {
    const token = /^Bearer (\S+)$/i.exec(authorization ?? '')?.[1];
    if (token) {
      try {
        const payload = jwt.verify(token, this.config.secret, {
          algorithms: ['HS256'], issuer: accessIssuer, audience: accessAudience,
        });
        if (typeof payload === 'object' && typeof payload.sub === 'string' && typeof payload.sid === 'string') {
          return { userId: payload.sub, familyId: payload.sid as string };
        }
      } catch {
        // 统一返回未认证；无需向客户端返回签名或时钟细节。
      }
    }
    throw apiError(401, 'UNAUTHENTICATED', '请重新登录');
  }

  // 锁定账号记录，让同一账号的认证写操作按固定顺序执行。
  private async lockAccount(tx: EntityManager, id: string) {
    const [account]: Account[] = await tx.query('SELECT * FROM users WHERE id = ? FOR UPDATE', [id]);
    return account;
  }

  // 统一撤销同一会话族的活跃续期记录。
  private revokeFamily(tx: EntityManager, familyId: string, now: Date) {
    return tx.query("UPDATE refresh_tokens SET status = 'REVOKED', revoked_at = ? WHERE family_id = ? AND status = 'ACTIVE'", [now, familyId]);
  }

  // 先识别系统管理员用户名，其余员工按有效工号查登录账号。
  private async findLogin(tx: EntityManager, identifier: string): Promise<Account | undefined> {
    const [admin]: Account[] = await tx.query(`SELECT u.* FROM users u WHERE u.username = ? AND ${adminIdentity}`, [identifier]);
    if (admin) return admin;
    const [employee]: Account[] = await tx.query(`SELECT u.*,e.employee_no AS employeeNo FROM employees e JOIN users u ON u.id = e.user_id
      WHERE e.employee_no = ? AND e.status = 'ACTIVE' AND NOT ${adminIdentity}`, [identifier]);
    return employee;
  }

  // 按当前账号与员工状态判断是否仍具有登录资格。
  private async canSignIn(tx: EntityManager, userId: string) {
    const [account] = await tx.query(`SELECT u.id FROM users u WHERE u.id = ? AND ${usableAccount}`, [userId]);
    return Boolean(account);
  }

  // 生成续期凭据，数据库中只保存用于校验的摘要。
  private async createRefresh(tx: EntityManager, userId: string, familyId: string, now: Date, expiresAt: Date) {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    await tx.query(
      "INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, status, issued_at, expires_at) VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)",
      [id, userId, familyId, digest(token), now, expiresAt],
    );
    return { id, token };
  }

  // 生成访问令牌并组装认证响应所需的会话与身份信息。
  private async session(tx: EntityManager, account: Account, familyId: string, refreshToken: string, expiresAt: Date) {
    return {
      accessToken: jwt.sign({ sid: familyId }, this.config.secret, {
        algorithm: 'HS256', expiresIn: ACCESS_TTL, subject: account.id, issuer: accessIssuer, audience: accessAudience,
      }),
      expiresIn: ACCESS_TTL,
      user: await this.publicUser(tx, account),
      refreshToken,
      expiresAt,
    };
  }

  // 组装角色、权限及全组织权限，并计算包含部门范围变化的授权版本。
  private async publicUser(tx: EntityManager, account: Account) {
    const grants: (PermissionGrant & { scopeKey: string })[] = await tx.query(
      `SELECT r.code AS roleCode,p.code AS permissionCode,s.scope_key AS scopeKey,s.scope_type AS scopeType
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id AND r.status = 'ACTIVE'
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
       JOIN role_scopes s ON s.user_role_id = ur.id
       WHERE ur.user_id = ? ORDER BY r.code,p.code,s.scope_key`,
      [account.id],
    );
    const [employee]: { id: string; departmentId: string; employeeNo: string; displayName: string }[] = await tx.query(
      `SELECT id,dept_id AS departmentId,employee_no AS employeeNo,display_name AS displayName
       FROM employees WHERE user_id = ? AND status = 'ACTIVE'`, [account.id],
    );
    // 部门树调整可能改变同一授权范围的有效成员，即使权限码没有变化。
    const departmentTree = grants.some(({ scopeType }) => scopeType === 'DEPARTMENT_TREE')
      ? await tx.query('SELECT id,parent_id AS parentId FROM departments ORDER BY id') : [];
    const globalPermissionCodes = [...new Set(grants.flatMap((grant) =>
      grant.permissionCode && effectiveScopeType(grant) === 'ALL' ? [grant.permissionCode] : []))];
    return {
      id: account.id,
      username: employee?.employeeNo ?? account.username,
      displayName: employee?.displayName ?? account.display_name,
      employeeId: employee?.id ?? null,
      authorizationVersion: digest(JSON.stringify([account.id, account.authz_revision, employee, grants, departmentTree, globalPermissionCodes])),
      roleCodes: [...new Set(grants.map(({ roleCode }) => roleCode))],
      permissionCodes: [...new Set(grants.flatMap(({ permissionCode }) => permissionCode ? [permissionCode] : []))],
      globalPermissionCodes,
    };
  }
}
