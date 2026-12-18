import axios from 'axios';

export interface CurrentUser {
  id: string;
  username: string;
  displayName: string;
  employeeId: string | null;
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

type Access = Pick<LoginSession, 'accessToken' | 'expiresIn'>;

let accessToken: string | null = null;
let expiresAt = 0;
let pendingRefresh: Promise<string | null> | undefined;
let generation = 0;
let transitioning = false;

function setAccess(session: Access | null) {
  accessToken = session?.accessToken ?? null;
  expiresAt = session ? Date.now() + session.expiresIn * 1000 : 0;
}

export const eltdSession = {
  getAccessToken: () => transitioning ? null : accessToken,
  needsRefresh: () => transitioning || !accessToken || expiresAt - Date.now() <= 30_000,

  refresh() {
    if (transitioning) return Promise.resolve(null);
    const previousGeneration = generation;
    pendingRefresh ??= eltdHttp.post('/api/v1/auth/refresh')
      .then(({ data }) => {
        if (previousGeneration !== generation) return null;
        const session = data?.data;
        setAccess(data?.code === 0 && typeof session?.accessToken === 'string'
          && Number.isFinite(session.expiresIn) && session.expiresIn > 0 ? session : null);
        return accessToken;
      })
      .catch((error: unknown) => {
        if (axios.isAxiosError(error) && error.response?.status === 401 && previousGeneration === generation) {
          setAccess(null);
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

  endTransition(session?: Access | null) {
    if (session !== undefined) setAccess(session);
    transitioning = false;
  },
};
