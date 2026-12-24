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

function setAccess(session: LoginSession | null) {
  accessToken = session?.accessToken ?? null;
  expiresAt = session ? Date.now() + session.expiresIn * 1000 : 0;
  if (session) {
    accountId = session.user.id;
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(accountKey, accountId);
  }
}

export function withEltdAuthLock<T>(action: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('eltd-auth-cookie', action) : action();
}

export const eltdSession = {
  getAccessToken: () => transitioning ? null : accessToken,
  getGeneration: () => generation,
  expectedAccount: () => accountId,
  accountChanged: () => accountChanged,
  needsRefresh: () => transitioning || !accessToken || expiresAt - Date.now() <= 30_000,

  refresh() {
    if (transitioning || accountChanged) return Promise.resolve(null);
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
        setAccess(null);
        return null;
      }
      setAccess(data?.code === 0 && typeof session?.user?.id === 'string' && typeof session.accessToken === 'string'
        && Number.isFinite(session.expiresIn) && session.expiresIn > 0 ? session as LoginSession : null);
      return accessToken;
    })
      .catch((error: unknown) => {
        if (axios.isAxiosError(error) && error.response?.status === 401 && previousGeneration === generation) {
          setAccess(null);
          if (error.response.data?.data?.reason === 'SESSION_CHANGED') accountChanged = true;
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
  },
};
