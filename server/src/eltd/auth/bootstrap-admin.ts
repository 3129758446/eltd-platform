import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createEltdDataSource, loadEltdEnv } from '../database/config';
import { ADMIN_WORKSPACE_PERMISSION } from './auth.config';
import { hashPassword } from './password';

async function bootstrapAdmin() {
  loadEltdEnv();
  const username = process.env.ELTD_BOOTSTRAP_USERNAME?.trim();
  const password = process.env.ELTD_BOOTSTRAP_PASSWORD;
  if (!username || username.length > 64 || !password || password.length < 12 || password.length > 128) {
    throw new Error('请提供 ELTD_BOOTSTRAP_USERNAME 与 12–128 字符的 ELTD_BOOTSTRAP_PASSWORD');
  }

  const source = await createEltdDataSource().initialize();
  try {
    if (await source.showMigrations()) throw new Error('请先执行 ELTD 数据库迁移');
    const passwordHash = await hashPassword(password);
    await source.transaction(async (tx) => {
      const userId = randomUUID();
      await tx.query('INSERT INTO users (id, username, password_hash, display_name) VALUES (?, ?, ?, ?)',
        [userId, username, passwordHash, username]);
      await tx.query("INSERT INTO roles (id, code, name) VALUES (?, 'admin', '系统管理员') ON DUPLICATE KEY UPDATE id = id", [randomUUID()]);
      await tx.query('INSERT INTO permissions (id, code, name) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE id = id',
        [randomUUID(), ADMIN_WORKSPACE_PERMISSION, '进入管理端']);
      const [role]: { id: string; status: string }[] = await tx.query("SELECT id, status FROM roles WHERE code = 'admin'");
      if (role.status !== 'ACTIVE') throw new Error('管理员角色已停用');
      const [permission]: { id: string }[] = await tx.query('SELECT id FROM permissions WHERE code = ?', [ADMIN_WORKSPACE_PERMISSION]);
      const grantId = randomUUID();
      await tx.query('INSERT INTO user_roles (id, user_id, role_id) VALUES (?, ?, ?)', [grantId, userId, role.id]);
      await tx.query("INSERT INTO role_scopes (id, user_role_id, scope_type) VALUES (?, ?, 'ALL')", [randomUUID(), grantId]);
      await tx.query('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE role_id = role_id',
        [role.id, permission.id]);
      await tx.query(`INSERT INTO role_permissions (role_id, permission_id)
        SELECT ?, p.id FROM permissions p WHERE p.code IN (
          'org:read','org:manage','employee:read','employee:manage','employee:bind','system:users','system:roles',
          'resource:read','resource:category:manage','resource:course:manage','resource:course:publish','system:audit:read',
          'training:template:read','training:template:manage','training:template:publish','training:plan:create','training:plan:approve','practice:review',
          'training:plan:publish','training:plan:direct-publish','training:plan:close','training:plan:transfer-owner'
        ) ON DUPLICATE KEY UPDATE role_id = role_id`, [role.id]);
    });
    console.log('ELTD 初始管理员已创建');
  } finally {
    await source.destroy();
  }
}

void bootstrapAdmin().catch((error: unknown) => {
  // mysql2 错误可能附带完整 SQL 和参数，命令行只打印错误类别。
  if (typeof error === 'object' && error && 'code' in error) {
    console.error('创建管理员失败，数据库错误：', error.code);
  } else {
    console.error(error instanceof Error ? error.message : '创建管理员失败');
  }
  process.exitCode = 1;
});
