import { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

// 同源代理部署无需跨域；直连 API 时只允许配置中的浏览器来源携带凭证。
export function createCorsOptions(env: NodeJS.ProcessEnv = process.env): CorsOptions {
  const configured = env.CORS_ORIGINS;
  const origins = configured === undefined
    ? (env.NODE_ENV === 'production' ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173'])
    : configured.split(',').map((origin) => origin.trim()).filter(Boolean);

  if (origins.includes('*')) {
    throw new Error('CORS_ORIGINS 不支持通配符，请填写明确的前端来源');
  }

  return { origin: origins.length ? origins : false, credentials: true };
}
