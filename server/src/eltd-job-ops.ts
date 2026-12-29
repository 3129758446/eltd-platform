// 部署维护者操作下发作业的受控 CLI。根据数据库状态、作业轮次、操作者及队列停机条件执行检查和恢复。
import 'reflect-metadata';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { EntityManager } from 'typeorm';
import { createEltdDataSource, loadEltdEnv } from './database/config';
import { Dispatch, dispatchId, publishConnection, queueName } from './training/publish-queue';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type State = Dispatch & { status: string; planStatus: string; dueAt: Date; expired: number; revision: number;
  type: string; successCount: number; failedCount: number; expectedCount: number };
class Refusal extends Error {
  constructor(readonly reason: string, readonly code: number = 2) { super(reason); }
}

// 等待 Redis 队列在有限时间内就绪。
async function waitForQueue(queue: Queue<Dispatch>) {
  let timeout: NodeJS.Timeout | undefined;
  try {
    await Promise.race([queue.waitUntilReady(),
      new Promise<never>((_resolve, reject) => { timeout = setTimeout(() => reject(new Refusal('QUEUE_STATE_UNAVAILABLE', 3)), 3000); })]);
  } finally {
    clearTimeout(timeout);
  }
}

// 读取计划和下发作业的状态快照，必要时按同一锁顺序获取写锁。
async function readState(tx: EntityManager, id: string, lock = false): Promise<State> {
  const [peek] = await tx.query("SELECT plan_id AS planId FROM async_jobs WHERE id = ? AND type = 'PLAN_PUBLISH'", [id]);
  if (!peek) throw new Refusal('JOB_NOT_FOUND');
  const lockSql = lock ? ' FOR UPDATE' : '';
  const [plan] = await tx.query(`SELECT status AS planStatus,due_at AS dueAt,revision,(UTC_TIMESTAMP(3) >= due_at) AS expired
    FROM training_plans WHERE id = ?${lockSql}`, [peek.planId]);
  const [job] = await tx.query(`SELECT id,plan_id AS planId,type,status,attempt,success_count AS successCount,
    failed_count AS failedCount,expected_count AS expectedCount FROM async_jobs WHERE id = ?${lockSql}`, [id]);
  if (!plan || !job) throw new Refusal('JOB_NOT_FOUND');
  return { ...plan, ...job };
}

// 确认队列已暂停且目标作业不在活跃处理期间。
async function requireIdle(queue: Queue<Dispatch>, state: State) {
  try {
    if (!await queue.isPaused()) throw new Refusal('QUEUE_MUST_BE_PAUSED');
    if (await queue.getWorkersCount()) throw new Refusal('WORKER_STILL_CONNECTED');
    const dispatch = await queue.getJobState(dispatchId(state));
    if (!['unknown','completed','failed'].includes(dispatch)) throw new Refusal('DISPATCH_STILL_RECOVERABLE');
    return dispatch;
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal('QUEUE_STATE_UNAVAILABLE', 3);
  }
}

// 核对受控运维命令使用的系统管理员账号。
async function requireOperator(tx: EntityManager, actorId: string) {
  const [actor] = await tx.query(`SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id
    JOIN roles r ON r.id = ur.role_id AND r.code = 'admin' AND r.status = 'ACTIVE'
    JOIN role_scopes s ON s.user_role_id = ur.id AND s.scope_type = 'ALL' WHERE u.id = ? AND u.status = 'ACTIVE'`, [actorId]);
  if (!actor) throw new Refusal('OPERATOR_NOT_AUTHORIZED', 3);
}

// 解析受控操作、核验前置条件，并区分检查与实际写入。
async function run() {
  loadEltdEnv();
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    'job-id': { type: 'string' }, 'expected-attempt': { type: 'string' }, action: { type: 'string' },
    reason: { type: 'string' }, apply: { type: 'boolean' },
  } });
  const [command] = positionals;
  if (positionals.length !== 1 || !['inspect','recover','pause','resume'].includes(command)) throw new Refusal('INVALID_COMMAND');
  const actorId = process.env.ELTD_JOB_OPS_ACTOR_ID?.toLowerCase();
  if (process.env.ELTD_JOB_OPS_ENABLED !== 'true' || !actorId || !uuid.test(actorId)) throw new Refusal('OPERATOR_NOT_CONFIGURED', 3);
  const url = process.env.ELTD_REDIS_URL?.trim();
  if (!url) throw new Refusal('QUEUE_NOT_CONFIGURED', 3);
  let connection: ReturnType<typeof publishConnection>;
  try { connection = publishConnection(url); } catch { throw new Refusal('QUEUE_CONFIGURATION_INVALID', 3); }
  const db = await createEltdDataSource().initialize();
  let redisQueue: Queue<Dispatch> | undefined;
  try {
    await requireOperator(db.manager, actorId);
    const queue = redisQueue = new Queue<Dispatch>(queueName, { prefix: process.env.ELTD_MYSQL_DATABASE?.trim(),
      connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 2500 } });
    queue.on('error', () => undefined);
    const queueReady = await waitForQueue(queue).then(() => true, () => false);
    if (!queueReady && command !== 'inspect') throw new Refusal('QUEUE_STATE_UNAVAILABLE', 3);
    if (command === 'pause' || command === 'resume') {
      if (Object.keys(values).length) throw new Refusal('INVALID_OPTIONS');
      if (command === 'pause') await queue.pause();
      else await queue.resume();
      return { paused: command === 'pause' };
    }
    const id = values['job-id']?.toLowerCase();
    if (!id || !uuid.test(id)) throw new Refusal('INVALID_JOB_ID');
    if (command === 'inspect') {
      const state = await readState(db.manager, id);
      const dispatch = queueReady ? await queue.getJobState(dispatchId(state)).catch(() => 'unavailable') : 'unavailable';
      return { ...state, environment: process.env.NODE_ENV === 'production' ? 'production' : 'local',
        dispatchId: dispatchId(state), dispatchState: dispatch };
    }
    const attemptArg = values['expected-attempt'] ?? '';
    const attempt = Number(attemptArg);
    const action = values.action;
    const reason = values.reason?.trim();
    if (!/^\d+$/.test(attemptArg) || attempt < 1 || attempt > 4294967295
      || (action !== 'requeue' && action !== 'fail') || !reason || reason.length > 500) throw new Refusal('INVALID_RECOVERY_OPTIONS');
    return await db.transaction('READ COMMITTED', async (tx) => {
      if (values.apply) {
        await tx.query('SELECT id FROM organization_write_lock WHERE id = 1 FOR UPDATE');
        await requireOperator(tx, actorId);
      }
      const state = await readState(tx, id, Boolean(values.apply));
      if (state.attempt !== attempt || state.planStatus !== 'PUBLISHING' || !['QUEUED','RUNNING','RETRY_PENDING'].includes(state.status)) {
        throw new Refusal('JOB_STATE_CHANGED');
      }
      if (state.revision >= 4294967295 || (action === 'requeue' && attempt >= 4294967295)) throw new Refusal('REVISION_EXHAUSTED');
      const dispatch = await requireIdle(queue, state);
      const [clock] = await tx.query('SELECT UTC_TIMESTAMP(3) >= CAST(? AS DATETIME(3)) AS expired', [state.dueAt]);
      const expired = Boolean(Number(clock.expired));
      if (action === 'requeue' && (expired || state.status !== 'RUNNING')) throw new Refusal(expired ? 'PUBLISH_DEADLINE_EXCEEDED' : 'JOB_NOT_RUNNING');
      if (!values.apply) return { jobId: id, action, beforeAttempt: attempt, dispatchState: dispatch, applied: false };
      const auditId = randomUUID();
      const failureReason = expired ? 'PUBLISH_DEADLINE_EXCEEDED' : 'OPERATOR_TERMINATED';
      if (action === 'requeue') {
        const updated = await tx.query(`UPDATE async_jobs j JOIN training_plans p ON p.id = j.plan_id
          SET j.status = 'QUEUED', j.attempt = j.attempt + 1,j.started_at = NULL,j.finished_at = NULL,j.last_error_code = NULL,j.dispatch_failures = 0,
            j.next_dispatch_at = UTC_TIMESTAMP(3) WHERE j.id = ? AND UTC_TIMESTAMP(3) < p.due_at`, [id]);
        if (!updated.affectedRows) throw new Refusal('PUBLISH_DEADLINE_EXCEEDED');
      } else {
        await tx.query("UPDATE training_plans SET status = 'PUBLISH_FAILED', revision = revision + 1 WHERE id = ?", [state.planId]);
        await tx.query(`UPDATE async_jobs SET status = 'FAILED',finished_at = UTC_TIMESTAMP(3),next_dispatch_at = NULL,
          last_error_code = ? WHERE id = ?`, [failureReason, id]);
      }
      const afterAttempt = action === 'requeue' ? attempt + 1 : attempt;
      await tx.query(`INSERT INTO audit_logs (id,actor_id,action,resource_type,resource_id,request_id,safe_detail,created_at)
        VALUES (?,?,?,'JOB',?,?,?,UTC_TIMESTAMP(3))`, [auditId, actorId, 'JOB_RECOVERY_' + action.toUpperCase(), id, auditId,
        JSON.stringify({ reason, planId: state.planId, beforeAttempt: attempt, afterAttempt, failureReason: action === 'fail' ? failureReason : null })]);
      return { jobId: id, action, beforeAttempt: attempt, afterAttempt, status: action === 'requeue' ? 'QUEUED' : 'FAILED', auditId, applied: true };
    });
  } finally {
    await redisQueue?.close().catch(() => undefined);
    await db.destroy();
  }
}

void run().then((result) => console.log(JSON.stringify(result))).catch((error: unknown) => {
  const refusal = error instanceof Refusal;
  console.error(JSON.stringify({ reason: refusal ? error.reason : error instanceof TypeError ? 'INVALID_OPTIONS' : 'JOB_OPS_FAILED' }));
  process.exitCode = refusal ? error.code : error instanceof TypeError ? 2 : 1;
});
