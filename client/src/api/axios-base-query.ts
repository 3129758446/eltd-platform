import { AxiosHeaders, isAxiosError } from 'axios';
import type { AxiosInstance, AxiosRequestConfig } from 'axios';
import type { BaseQueryFn } from '@reduxjs/toolkit/query';

type Request = Pick<AxiosRequestConfig, 'url' | 'method' | 'params' | 'data'> & {
  headers?: Record<string, string>;
  skipRefresh?: boolean;
  responseType?: 'blob';
};

export type EltdApiError = {
  status: number | 'FETCH_ERROR' | 'INVALID_RESPONSE' | 'CANCELLED';
  message: string;
  reason?: string;
  requestId?: string;
};

type Session = {
  getAccessToken: () => string | null;
  needsRefresh?: () => boolean;
  getGeneration?: () => number;
  accountChanged?: () => boolean;
  refresh: () => Promise<string | null>;
};

type Envelope = { code: number; msg: string; data: unknown; requestId: string };

function isEnvelope(value: unknown): value is Envelope {
  return typeof value === 'object' && value !== null
    && 'code' in value && typeof value.code === 'number'
    && 'msg' in value && typeof value.msg === 'string'
    && 'requestId' in value && typeof value.requestId === 'string'
    && 'data' in value;
}

function reasonFrom(data: unknown) {
  return typeof data === 'object' && data !== null
    && 'reason' in data && typeof data.reason === 'string'
    ? data.reason : undefined;
}

function normalizeError(error: unknown, signal: AbortSignal): EltdApiError {
  if (signal.aborted) return { status: 'CANCELLED', message: '请求已取消' };
  if (!isAxiosError(error) || !error.response) {
    return { status: 'FETCH_ERROR', message: '无法连接 ELTD 服务' };
  }
  const { status, data } = error.response;
  if (!isEnvelope(data)) return { status, message: 'ELTD 请求失败' };
  return { status, message: data.msg, reason: reasonFrom(data.data), requestId: data.requestId };
}

// 同一会话共享令牌刷新；只有可安全重放的请求才会在刷新后重发。
export function createAxiosBaseQuery(
  http: AxiosInstance,
  session?: Session,
): BaseQueryFn<Request, unknown, EltdApiError> {
  let refreshing: Promise<string | null> | undefined;
  const refreshOnce = (activeSession: Session) => {
    refreshing ??= activeSession.refresh().finally(() => { refreshing = undefined; });
    return refreshing;
  };

  return async ({ skipRefresh, ...request }, { signal }) => {
    const headers = new AxiosHeaders(request.headers);
    const method = (request.method ?? 'GET').toUpperCase();
    const read = method === 'GET' || method === 'HEAD';
    const canReplay = read || headers.has('Idempotency-Key');
    const generation = session?.getGeneration?.();
    const changed = () => !skipRefresh && (session?.accountChanged?.() || session?.getGeneration?.() !== generation);
    const sessionChanged = { error: { status: 401, reason: 'SESSION_CHANGED', message: '浏览器账号已切换，请重新登录' } };
    let token = session?.getAccessToken();
    const send = async (accessToken?: string | null) => {
      if (changed()) return sessionChanged;
      if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
      const { data } = await http.request<unknown>({ ...request, headers, signal });
      if (changed()) return sessionChanged;
      if (request.responseType === 'blob' && data instanceof Blob) return { data };
      if (!isEnvelope(data) || data.code !== 0) {
        return { error: { status: 'INVALID_RESPONSE' as const, message: 'ELTD 响应格式不正确' } };
      }
      return { data: data.data };
    };

    if (changed()) return sessionChanged;
    if (!read && !skipRefresh && session?.needsRefresh?.()) {
      try {
        token = await refreshOnce(session);
      } catch (error) {
        return { error: normalizeError(error, signal) };
      }
      if (signal.aborted) return { error: { status: 'CANCELLED', message: '请求已取消' } };
      if (changed()) return sessionChanged;
      if (!token || token !== session.getAccessToken()) {
        return { error: { status: 401, reason: 'SESSION_REVOKED', message: '请重新登录' } };
      }
    }

    try {
      return await send(token);
    } catch (error) {
      const original = normalizeError(error, signal);
      if (changed()) return sessionChanged;
      if (original.status !== 401 || !session || skipRefresh || !canReplay) {
        return { error: original };
      }

      try {
        // 刷新请求与单个页面的 AbortSignal 解耦；取消的请求不会重放。
        const currentToken = session.getAccessToken();
        let nextToken = currentToken && currentToken !== token ? currentToken : null;
        if (!nextToken) nextToken = await refreshOnce(session);
        if (signal.aborted) return { error: normalizeError(error, signal) };
        if (changed()) return sessionChanged;
        return nextToken ? await send(nextToken) : { error: original };
      } catch (retryError) {
        return { error: normalizeError(retryError, signal) };
      }
    }
  };
}
