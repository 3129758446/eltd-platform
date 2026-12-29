// 管理员工工号登录的共用写入，包括账号创建、默认凭据和重置时的会话撤销。
import { randomUUID } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { adminIdentity } from '../auth/admin-identity';
import { employeeDefaultCredential } from '../auth/password';
import { conflict, revokeAccountSessions } from './organization-access';

// 检查工号是否与系统管理员用户名冲突，员工工号唯一性由数据库约束保障。
export async function requireAvailableEmployeeNo(tx: EntityManager, employeeNo: string, reason?: string) {
  const [admin] = await tx.query(`SELECT u.id FROM users u WHERE u.username = ? AND ${adminIdentity}`, [employeeNo]);
  if (admin) conflict('工号与系统管理员用户名冲突', reason);
}

// 为新增员工创建以工号登录的账号，供员工记录绑定。
export async function createEmployeeLogin(tx: EntityManager, employee: { id: string; displayName: string }) {
  const userId = randomUUID();
  await tx.query('INSERT INTO users (id, username, password_hash, display_name) VALUES (?, ?, ?, ?)',
    [userId, 'employee-' + userId, employeeDefaultCredential, employee.displayName]);
  const result: { affectedRows: number } = await tx.query(
    'UPDATE employees SET user_id = ? WHERE id = ? AND user_id IS NULL', [userId, employee.id],
  );
  // 调用方在事务内开户。意外冲突必须整笔回滚，避免留下孤立的凭据。
  if (result.affectedRows !== 1) throw new Error('员工开户时关联状态已变化');
  return userId;
}

// 重置为员工默认凭据并使当前会话失效。
export async function resetEmployeeLogin(tx: EntityManager, employee: { id: string; displayName: string; userId: string | null }) {
  if (!employee.userId) {
    await createEmployeeLogin(tx, employee);
    return;
  }
  await revokeAccountSessions(tx, employee.userId);
  await tx.query("UPDATE users SET password_hash = ?, status = 'ACTIVE', display_name = ? WHERE id = ?",
    [employeeDefaultCredential, employee.displayName, employee.userId]);
}
