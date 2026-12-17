import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

// 预哈希令所有 UTF-8 字节参与校验，同时限制 bcrypt 输入长度。
export function hashPassword(password: string) {
  return bcrypt.hash(digest(password), 12);
}

export function matchesPassword(password: string, hash: string) {
  return bcrypt.compare(digest(password), hash);
}
