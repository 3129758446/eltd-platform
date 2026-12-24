import { createHash, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

// 预哈希令所有 UTF-8 字节参与校验，同时限制 bcrypt 输入长度。
export function hashPassword(password: string) {
  return bcrypt.hash(digest(password), 12);
}

function matchesPassword(password: string, hash: string) {
  return bcrypt.compare(digest(password), hash);
}

// 初始凭据由工号确定。修改密码后，标识由普通 bcrypt 摘要替换。
export const employeeDefaultCredential = 'EMPLOYEE_NO_DEFAULT';
const dummyHash = '$2a$12$C6UzMDM.H6dfI/f/IKcEe.bQj9BVMJzGQpnRD5sF5ChAJCI7Y2v9a';

export async function matchesLoginPassword(password: string, stored?: string, employeeNo?: string) {
  if (stored !== employeeDefaultCredential) return matchesPassword(password, stored ?? dummyHash);
  // 默认凭据也走一次 bcrypt，避免与普通凭据或未知工号产生明显的响应时间差。
  await matchesPassword(password, dummyHash);
  return employeeNo !== undefined &&
    timingSafeEqual(Buffer.from(digest(employeeNo), 'hex'), Buffer.from(digest(password), 'hex'));
}
