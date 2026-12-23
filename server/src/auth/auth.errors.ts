import { HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export function apiError(status: number, reason: string, msg: string, code = status * 100 + 1) {
  return new HttpException({ code, msg, data: { reason }, requestId: randomUUID() }, status);
}

export function success<T>(data: T, requestId: string = randomUUID()) {
  return { code: 0, msg: 'success', data, requestId };
}
