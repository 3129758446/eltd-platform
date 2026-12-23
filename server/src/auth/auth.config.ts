export const ELTD_AUTH_CONFIG = Symbol('ELTD_AUTH_CONFIG');
export const ELTD_REFRESH_COOKIE = 'eltd_refresh';
export const ACCESS_TTL = 15 * 60;
export const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ADMIN_WORKSPACE_PERMISSION = 'workspace:admin';

export interface EltdAuthConfig {
  secret: string;
  webOrigin: string;
  secureCookies: boolean;
}

export function readEltdAuthConfig(env = process.env): EltdAuthConfig {
  const secret = env.ELTD_AUTH_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error('ELTD_AUTH_SECRET 必须设置为至少 32 字节的独立密钥');
  }
  const origin = env.ELTD_WEB_ORIGIN ?? 'http://127.0.0.1:5174';
  const url = new URL(origin);
  if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('ELTD_WEB_ORIGIN 必须是完整来源，不含路径或末尾斜杠');
  }
  if (env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error('ELTD 生产环境要求 HTTPS 来源');
  }
  return { secret, webOrigin: url.origin, secureCookies: url.protocol === 'https:' };
}
