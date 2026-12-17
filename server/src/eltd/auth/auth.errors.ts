import { HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export function apiError(status: number, reason: string, msg: string) {
  return new HttpException({ code: status * 100 + 1, msg, data: { reason }, requestId: randomUUID() }, status);
}

export function success<T>(data: T) {
  return { code: 0, msg: 'success', data, requestId: randomUUID() };
}
