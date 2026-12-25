import axios from 'axios';

export interface CurrentUser {
  id: string;
  username: string;
  displayName: string;
  employeeId: string | null;
  authorizationVersion?: string;
  roleCodes: string[];
  permissionCodes: string[];
  globalPermissionCodes: string[];
}

export interface LoginSession {
  accessToken: string;
  expiresIn: number;
  sessionExpiresAt?: string;
  user: CurrentUser;
}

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

function invalidateSession() {
  if (sessionDeadline === -1) return;
  generation += 1;
  setAccess(null, true);
}

export function withEltdAuthLock<T>(action: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('eltd-auth-cookie', action) : action();
}

export const eltdSession = {
  getAccessToken: () => transitioning ? null : accessToken,
  getGeneration: () => generation,
  expectedAccount: () => accountId,
  accountChanged: () => accountChanged,
  getSessionDeadline: () => sessionDeadline,
  subscribe(listener: () => void) {
    sessionListeners.add(listener);
    return () => { sessionListeners.delete(listener); };
  },
  expireIfDue(deadline: number) {
    if (!transitioning && deadline > 0 && deadline === sessionDeadline && Date.now() >= deadline) invalidateSession();
  },
  needsRefresh: () => transitioning || !accessToken || expiresAt - Date.now() <= 30_000,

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

  async beginTransition() {
    transitioning = true;
    generation += 1;
    await pendingRefresh?.catch(() => undefined);
  },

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
