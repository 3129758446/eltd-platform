import axios from 'axios';

export interface CurrentUser {
  id: string;
  username: string;
  displayName: string;
  employeeId: string | null;
  roleCodes: string[];
  permissionCodes: string[];
}

export interface LoginSession {
  accessToken: string;
  expiresIn: number;
  user: CurrentUser;
}

export const eltdHttp = axios.create({ baseURL: '/', allowAbsoluteUrls: false, timeout: 5_000 });

let accessToken: string | null = null;
let pendingRefresh: Promise<string | null> | undefined;
let generation = 0;
let transitioning = false;

export const eltdSession = {
  getAccessToken: () => accessToken,

  refresh() {
    if (transitioning) return Promise.resolve(null);
    const previousGeneration = generation;
    pendingRefresh ??= eltdHttp.post('/api/v1/auth/refresh')
      .then(({ data }) => {
        if (previousGeneration !== generation) return null;
        accessToken = data?.code === 0 && typeof data.data?.accessToken === 'string'
          ? data.data.accessToken : null;
        return accessToken;
      })
      .catch((error: unknown) => {
        if (axios.isAxiosError(error) && error.response?.status === 401 && previousGeneration === generation) {
          accessToken = null;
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

  endTransition(nextToken?: string | null) {
    if (nextToken !== undefined) accessToken = nextToken;
    transitioning = false;
  },
};
