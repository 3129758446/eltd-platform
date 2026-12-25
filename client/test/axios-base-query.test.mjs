import assert from 'node:assert/strict';
import { test } from 'node:test';
import axios, { AxiosError } from 'axios';
import { createAxiosBaseQuery } from '../src/api/axios-base-query.ts';
import { eltdHttp, eltdSession } from '../src/api/session.ts';

const context = (signal = new AbortController().signal) => ({ signal });
const envelope = (data) => ({ code: 0, msg: 'success', requestId: 'test', data });

test('到达当前会话截止时间后中止续期，旧截止时间不影响新登录', async () => {
  const past = Date.now() - 1_000;
  const future = Date.now() + 60_000;
  const session = (deadline) => ({ user: { id: 'deadline-fixture' }, accessToken: 'fixture', expiresIn: 900,
    sessionExpiresAt: new Date(deadline).toISOString() });
  const events = [];
  const unsubscribe = eltdSession.subscribe(() => events.push(eltdSession.getSessionDeadline()));
  try {
    eltdSession.endTransition(session(future));
    eltdSession.expireIfDue(past);
    assert.equal(eltdSession.getAccessToken(), 'fixture');
    eltdSession.endTransition(session(past));
    eltdSession.expireIfDue(past);
    assert.equal(eltdSession.getAccessToken(), null);
    assert.equal(await eltdSession.refresh(), null);
    assert.deepEqual(events, [future, past, -1]);
  } finally {
    unsubscribe();
    eltdSession.endTransition(null);
  }
});

test('会话到期时在途刷新无法恢复旧登录', async (t) => {
  const deadline = Date.now() + 60_000;
  const previousAdapter = eltdHttp.defaults.adapter;
  const session = { user: { id: 'in-flight-expiry' }, accessToken: 'fixture', expiresIn: 900,
    sessionExpiresAt: new Date(deadline).toISOString() };
  let release;
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  eltdHttp.defaults.adapter = () => new Promise((resolve) => { release = resolve; started(); });
  try {
    eltdSession.endTransition(session);
    const pending = eltdSession.refresh();
    await ready;
    const clock = t.mock.method(Date, 'now', () => deadline);
    eltdSession.expireIfDue(deadline);
    release({ data: envelope({ ...session, accessToken: 'late-token' }) });
    assert.equal(await pending, null);
    assert.equal(eltdSession.getAccessToken(), null);
    assert.equal(eltdSession.getSessionDeadline(), -1);
    clock.mock.restore();
  } finally {
    eltdHttp.defaults.adapter = previousAdapter;
    eltdSession.endTransition(null);
  }
});

function deny(config) {
  return new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
    status: 401,
    data: { code: 401, msg: '未登录', data: { reason: 'UNAUTHENTICATED' }, requestId: 'req-1' },
  });
}

test('解包成功响应并将同一个取消信号传给 Axios', async () => {
  const api = context();
  const query = createAxiosBaseQuery(axios.create({
    adapter: async (config) => {
      assert.equal(config.signal, api.signal);
      return { data: envelope({ status: 'UP' }) };
    },
  }));

  assert.deepEqual(await query({ url: '/health/ready' }, api, {}), { data: { status: 'UP' } });
});

test('T11 的 20 个并发 401 共享一次刷新并分别重放查询', async () => {
  let token = 'old';
  let denied = 0;
  let refreshes = 0;
  let succeeded = 0;
  const query = createAxiosBaseQuery(axios.create({
    adapter: async (config) => {
      if (config.headers.get('Authorization') === 'Bearer old') {
        denied += 1;
        throw deny(config);
      }
      assert.equal(config.headers.get('Authorization'), 'Bearer new');
      succeeded += 1;
      return { data: envelope(null) };
    },
  }), {
    getAccessToken: () => token,
    refresh: async () => {
      refreshes += 1;
      await new Promise((resolve) => setImmediate(resolve));
      token = 'new';
      return token;
    },
  });

  const results = await Promise.all(Array.from({ length: 20 }, (_, index) =>
    query({ url: '/api/v1/items/' + index }, context(), {})));
  assert.deepEqual(results, Array.from({ length: 20 }, () => ({ data: null })));
  assert.equal(denied, 20);
  assert.equal(refreshes, 1);
  assert.equal(succeeded, 20);
});

test('无幂等标识的写请求和明确跳过刷新的请求保留原始错误', async () => {
  const query = createAxiosBaseQuery(axios.create({
    adapter: async (config) => { throw deny(config); },
  }), {
    getAccessToken: () => 'old',
    refresh: async () => assert.fail('不应刷新'),
  });

  for (const request of [
    { method: 'POST', url: '/api/v1/write' },
    { url: '/health/ready', skipRefresh: true },
  ]) {
    assert.deepEqual(await query(request, context(), {}), {
      error: { status: 401, message: '未登录', reason: 'UNAUTHENTICATED', requestId: 'req-1' },
    });
  }
});

test('等待刷新时取消的请求不会重放', async () => {
  const controller = new AbortController();
  let sent = 0;
  const query = createAxiosBaseQuery(axios.create({
    adapter: async (config) => { sent += 1; throw deny(config); },
  }), {
    getAccessToken: () => 'old',
    refresh: async () => {
      controller.abort();
      return 'new';
    },
  });

  const result = await query({ url: '/api/v1/data' }, context(controller.signal), {});
  assert.equal(result.error?.status, 'CANCELLED');
  assert.equal(sent, 1);
});

test('令牌过期时并发写入共享预刷新，每条写请求只发送一次', async () => {
  let token = 'expired';
  let refreshes = 0;
  const sent = [];
  const query = createAxiosBaseQuery(axios.create({
    adapter: async (config) => {
      assert.equal(config.headers.get('Authorization'), 'Bearer renewed');
      sent.push(config.url);
      if (config.method === 'put') throw deny(config);
      return { data: envelope(null) };
    },
  }), {
    getAccessToken: () => token,
    needsRefresh: () => token === 'expired',
    refresh: async () => {
      refreshes += 1;
      await new Promise((resolve) => setImmediate(resolve));
      token = 'renewed';
      return token;
    },
  });

  const [created, rejected] = await Promise.all([
    query({ url: '/api/v1/employees', method: 'POST' }, context(), {}),
    query({ url: '/api/v1/employees/1/account', method: 'PUT' }, context(), {}),
  ]);
  assert.deepEqual(created, { data: null });
  assert.equal(rejected.error?.status, 401);
  assert.equal(refreshes, 1);
  assert.deepEqual(sent, ['/api/v1/employees', '/api/v1/employees/1/account']);
});

test('旧标签收到不同账号的续期结果时中止写请求', async () => {
  const adapter = eltdHttp.defaults.adapter;
  const first = { accessToken: 'first-account-token', expiresIn: 1, user: { id: 'first-account' } };
  let writes = 0;
  eltdSession.endTransition(first);
  try {
    eltdHttp.defaults.adapter = async (config) => {
      assert.equal(config.url, '/api/v1/auth/refresh');
      assert.equal(config.headers.get('X-ELTD-Account'), first.user.id);
      return { data: envelope({ accessToken: 'other-account-token', expiresIn: 900, user: { id: 'other-account' } }) };
    };
    const query = createAxiosBaseQuery(axios.create({
      adapter: async () => { writes += 1; return { data: envelope(null) }; },
    }), eltdSession);
    const result = await query({ url: '/api/v1/employees', method: 'POST' }, context(), {});
    assert.equal(result.error?.reason, 'SESSION_CHANGED');
    assert.equal(eltdSession.getAccessToken(), null);
    assert.equal(writes, 0);
  } finally {
    eltdHttp.defaults.adapter = adapter;
    eltdSession.endTransition(null);
  }
});

test('T11 退出期间已经在途的续期不会恢复会话或重放查询', async () => {
  const adapter = eltdHttp.defaults.adapter;
  const first = { accessToken: 'logout-test-token', expiresIn: 900, user: { id: 'logout-test-account' } };
  const refreshStarted = Promise.withResolvers();
  const refreshResponse = Promise.withResolvers();
  let sent = 0;
  eltdSession.endTransition(first);
  try {
    eltdHttp.defaults.adapter = async (config) => {
      assert.equal(config.url, '/api/v1/auth/refresh');
      refreshStarted.resolve();
      await refreshResponse.promise;
      return { data: envelope({ ...first, accessToken: 'late-refresh-token' }) };
    };
    const query = createAxiosBaseQuery(axios.create({
      adapter: async (config) => {
        sent += 1;
        throw deny(config);
      },
    }), eltdSession);
    const request = query({ url: '/api/v1/employees' }, context(), {});
    await refreshStarted.promise;
    const logout = eltdSession.beginTransition();
    refreshResponse.resolve();
    await logout;
    eltdSession.endTransition(null);
    assert.equal((await request).error?.reason, 'SESSION_CHANGED');
    assert.equal(eltdSession.getAccessToken(), null);
    assert.equal(eltdSession.expectedAccount(), null);
    assert.equal(sent, 1);
  } finally {
    refreshResponse.resolve();
    eltdHttp.defaults.adapter = adapter;
    eltdSession.endTransition(null);
  }
});
