// 构造 API 统一响应信封，供 Controller、业务校验和异常过滤器使用。
import { HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

// 用 HTTP 状态、业务原因和请求 ID 创建异常。
export function apiError(status: number, reason: string, msg: string, code = status * 100 + 1) {
  return new HttpException({ code, msg, data: { reason }, requestId: randomUUID() }, status);
}

// 包装成功数据，保留调用者传入的审计请求 ID。
export function success<T>(data: T, requestId: string = randomUUID()) {
  return { code: 0, msg: 'success', data, requestId };
}
