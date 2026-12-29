// 维护当前标签页的身份、内存令牌、会话截止及并发续期。
import axios from 'axios';

// 当前用户身份与权限快照，授权版本用于检测数据范围变更。
export interface CurrentUser {
  id: string;
  username: string;
  displayName: string;
  employeeId: string | null;
  // 角色或数据范围变化时更新，供客户端重新校验缓存。
  authorizationVersion?: string;
  roleCodes: string[];
  // 当前账号在任一授权范围内拥有的权限码。
  permissionCodes: string[];
  // 当前账号拥有全组织授权的权限码。
  globalPermissionCodes: string[];
}

// 登录或续期返回的访问令牌与会话信息，expiresIn 单位为秒。
export interface LoginSession {
  accessToken: string;
  expiresIn: number;
  // 整个登录会话的截止时间，独立于访问令牌的有效期。
  sessionExpiresAt?: string;
  user: CurrentUser;
}

// 同源 HTTP 客户端，认证 Cookie 由浏览器随请求携带。
export const eltdHttp = axios.create({ baseURL: '/', allowAbsoluteUrls: false, timeout: 5_000 });

const accountKey = 'eltd:tab-account';

let accessToken: string | null = null;
let accountId = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(accountKey);
let expiresAt = 0;
let pendingRefresh: Promise<string | null> | undefined;
let generation = 0;
let transitioning = false;
let accountChanged = false;
let sessionDeadline = 0;
const sessionListeners = new Set<() => void>();

// 更新内存令牌和截止时间，只将标签页绑定的账号 ID 写入 sessionStorage。
function setAccess(session: LoginSession | null, invalid = false) {
  accessToken = session?.accessToken ?? null;
  expiresAt = session ? Date.now() + session.expiresIn * 1000 : 0;
  const deadline = Date.parse(session?.sessionExpiresAt ?? '');
  const nextDeadline = invalid ? -1 : Number.isFinite(deadline) ? deadline : 0;
  if (session) {
    accountId = session.user.id;
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(accountKey, accountId);
  }
  if (nextDeadline !== sessionDeadline) {
    sessionDeadline = nextDeadline;
    for (const listener of sessionListeners) listener();
  }
}

// 作废当前会话一次，并递增代次以丢弃旧的在途响应。
function invalidateSession() {
  if (sessionDeadline === -1) return;
  generation += 1;
  setAccess(null, true);
}

// 浏览器支持 Web Locks 时串行执行同源标签页的登录、退出和续期。
export function withEltdAuthLock<T>(action: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('eltd-auth-cookie', action) : action();
}

// 提供当前会话状态，过期通知由工作台订阅。
export const eltdSession = {
  getAccessToken: () => transitioning ? null : accessToken,
  getGeneration: () => generation,
  expectedAccount: () => accountId,
  accountChanged: () => accountChanged,
  // 毫秒时间戳。0 表示暂无截止，-1 表示会话已失效。
  getSessionDeadline: () => sessionDeadline,
  subscribe(listener: () => void) {
    sessionListeners.add(listener);
    return () => { sessionListeners.delete(listener); };
  },
  // 只处理当前截止值，忽略前一会话已排队的计时器。
  expireIfDue(deadline: number) {
    if (!transitioning && deadline > 0 && deadline === sessionDeadline && Date.now() >= deadline) invalidateSession();
  },
  needsRefresh: () => transitioning || !accessToken || expiresAt - Date.now() <= 30_000,

  // POST /api/v1/auth/refresh。共享在途请求，并核对续期响应的账号与会话代次。
  refresh() {
    if (transitioning || accountChanged || sessionDeadline === -1) return Promise.resolve(null);
    if (sessionDeadline > 0 && Date.now() >= sessionDeadline) {
      invalidateSession();
      return Promise.resolve(null);
    }
    const previousGeneration = generation;
    pendingRefresh ??= withEltdAuthLock(async () => {
      if (previousGeneration !== generation) return null;
      const expected = accountId;
      const { data } = await eltdHttp.post('/api/v1/auth/refresh', undefined, {
        headers: expected ? { 'X-ELTD-Account': expected } : undefined,
      });
      if (previousGeneration !== generation) return null;
      const session = data?.data;
      if (expected && session?.user?.id && expected !== session.user.id) {
        accountChanged = true;
        invalidateSession();
        return null;
      }
      if (data?.code !== 0 || typeof session?.user?.id !== 'string' || typeof session.accessToken !== 'string'
        || !Number.isFinite(session.expiresIn) || session.expiresIn <= 0) {
        invalidateSession();
        return null;
      }
      setAccess(session as LoginSession);
      return accessToken;
    })
      .catch((error: unknown) => {
        if (axios.isAxiosError(error) && error.response?.status === 401 && previousGeneration === generation) {
          if (error.response.data?.data?.reason === 'SESSION_CHANGED') accountChanged = true;
          invalidateSession();
        }
        throw error;
      })
      .finally(() => { pendingRefresh = undefined; });
    return pendingRefresh;
  },

  // 切换认证状态前屏蔽访问令牌，等旧续期结束后再发出认证命令。
  async beginTransition() {
    transitioning = true;
    generation += 1;
    await pendingRefresh?.catch(() => undefined);
  },

  // 有新会话时替换，null 时清理，undefined 时保留仍有效的旧会话。
  endTransition(session?: LoginSession | null) {
    if (session !== undefined) {
      accountChanged = false;
      if (!session) {
        accountId = null;
        if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(accountKey);
      }
      setAccess(session);
    }
    transitioning = false;
    if (session === undefined && sessionDeadline > 0 && Date.now() >= sessionDeadline) invalidateSession();
  },
};
