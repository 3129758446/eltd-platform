// 封装现有密码校验与摘要辅助函数，认证服务和员工账号流程共用。
import { createHash, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';

// 生成固定格式摘要，用于既有凭据和会话处理。
export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

// 预哈希令所有 UTF-8 字节参与校验，同时限制 bcrypt 输入长度。
export function hashPassword(password: string) {
  return bcrypt.hash(digest(password), 12);
}

// 通过项目约定的密码校验流程比较输入与已有哈希。
function matchesPassword(password: string, hash: string) {
  return bcrypt.compare(digest(password), hash);
}

// 初始凭据由工号确定。修改密码后，标识由普通 bcrypt 摘要替换。
export const employeeDefaultCredential = 'EMPLOYEE_NO_DEFAULT';
const dummyHash = '$2a$12$C6UzMDM.H6dfI/f/IKcEe.bQj9BVMJzGQpnRD5sF5ChAJCI7Y2v9a';

// 根据账号的凭据类型校验登录密码，支持员工初始凭据。
export async function matchesLoginPassword(password: string, stored?: string, employeeNo?: string) {
  if (stored !== employeeDefaultCredential) return matchesPassword(password, stored ?? dummyHash);
  // 默认凭据也走一次 bcrypt，避免与普通凭据或未知工号产生明显的响应时间差。
  await matchesPassword(password, dummyHash);
  return employeeNo !== undefined &&
    timingSafeEqual(Buffer.from(digest(employeeNo), 'hex'), Buffer.from(digest(password), 'hex'));
}
