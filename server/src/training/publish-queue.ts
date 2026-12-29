// 负责计划下发的 MySQL 持久化扫描、BullMQ 派发与成员任务生成。以作业轮次作为处理边界，完成后对账并激活计划。
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Job, Queue, UnrecoverableError, Worker } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { EntityManager, QueryFailedError } from 'typeorm';
import { EltdDatabaseService } from '../database/eltd-database.service';

export type Dispatch = { id: string; planId: string; attempt: number };
type Locked = Dispatch & {
  status: string; planStatus: string; templateVersionId: string; dueAt: Date; expectedCount: number; expired: number;
  dispatchFailures: number;
};
const transientFailure = 'TRANSIENT_DEPENDENCY_FAILURE';
type Failure = 'PUBLISH_DEADLINE_EXCEEDED' | 'PROCESSING_FAILED' | 'INTEGRITY_MISMATCH' | 'DISPATCH_EXHAUSTED' | typeof transientFailure;
const active = "('QUEUED','RETRY_PENDING','RUNNING')";
const maxDispatchFailures = 3;
// 把作业 ID 和执行轮次绑定为派发标识，旧轮次与新轮次分别处理。
export const dispatchId = (item: Dispatch) => `${item.id}-${item.attempt}`;
export const queueName = 'training-publish';
class DeadlineReached extends Error {}
class IntegrityMismatch extends Error {}

const transientDatabaseCodes = new Set([
  'ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT', 'ER_CON_COUNT_ERROR', 'ER_SERVER_SHUTDOWN',
  'PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE',
]);

// 为 Worker 处理失败映射业务可识别的错误原因。
function processingError(error: unknown) {
  const driverError: unknown = error instanceof QueryFailedError ? error.driverError : error;
  if (driverError instanceof Error && 'code' in driverError && typeof driverError.code === 'string'
    && transientDatabaseCodes.has(driverError.code)) return new Error(transientFailure);
  return new UnrecoverableError('PROCESSING_FAILED');
}

// 解析配置的 Redis 连接参数，供发布和文件作业使用。
export function publishConnection(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('ELTD_REDIS_URL 须为 redis 或 rediss 连接地址'); }
  const db = Number(url.pathname.slice(1) || 0);
  if (!['redis:', 'rediss:'].includes(url.protocol) || !url.hostname
    || !/^\/(?:[0-9]+)?$|^$/.test(url.pathname) || !Number.isSafeInteger(db) || url.search || url.hash) {
    throw new Error('ELTD_REDIS_URL 须为 redis 或 rediss 连接地址');
  }
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 6379), db,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}) };
}

@Injectable()
export class PublishQueue implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PublishQueue.name);
  private queue?: Queue<Dispatch>;
  private worker?: Worker<Dispatch>;
  private interval?: NodeJS.Timeout;
  private dispatching?: Promise<void>;

  constructor(private readonly database: EltdDatabaseService) {}

  // 在环境配置允许时初始化队列和 Worker，并安排派发轮询。
  onModuleInit() {
    const url = process.env.ELTD_REDIS_URL?.trim();
    const enabled = process.env.ELTD_PUBLISH_WORKER_ENABLED ?? String(process.env.NODE_ENV !== 'production');
    if (!url) return;
    const connection = publishConnection(url);
    if (enabled !== 'true') return;
    const prefix = process.env.ELTD_MYSQL_DATABASE?.trim();
    this.queue = new Queue<Dispatch>(queueName, {
      prefix, connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 2500 },
    });
    this.worker = new Worker<Dispatch>(queueName, (job) => this.run(job), {
      prefix, connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1,
    });
    this.queue.on('error', () => this.logger.warn('培训下发队列连接异常'));
    this.worker.on('error', () => this.logger.warn('培训下发 Worker 连接异常'));
    const start = () => {
      if (this.dispatching) return;
      this.dispatching = this.poll().catch(() => this.logger.warn('培训下发扫描异常')).finally(() => { this.dispatching = undefined; });
    };
    start();
    this.interval = setInterval(start, 1000);
    this.interval.unref();
  }

  // 停止轮询并释放 Worker 和队列连接。
  async onModuleDestroy() {
    if (this.interval) clearInterval(this.interval);
    await this.dispatching;
    await this.worker?.close();
    await this.queue?.close();
  }

  // 从数据库领取待派发作业，将对应轮次投递到 Redis。
  private async poll() {
    const db = await this.database.initialize();
    const rows: (Dispatch & { expired: number; status: Locked['status'] })[] = await db.query(`SELECT j.id,j.plan_id AS planId,j.attempt,j.status,
      (UTC_TIMESTAMP(3) >= p.due_at) AS expired FROM async_jobs j JOIN training_plans p ON p.id = j.plan_id
      WHERE j.type = 'PLAN_PUBLISH' AND j.status IN ${active} AND p.status = 'PUBLISHING'
        AND (UTC_TIMESTAMP(3) >= p.due_at OR j.next_dispatch_at <= UTC_TIMESTAMP(3))
      ORDER BY expired DESC,j.next_dispatch_at,j.id LIMIT 100`);
    for (const row of rows) {
      if (Number(row.expired)) {
        await this.fail(row, 'PUBLISH_DEADLINE_EXCEEDED');
        continue;
      }
      const reserved = await db.query(`UPDATE async_jobs SET next_dispatch_at = UTC_TIMESTAMP(3) + INTERVAL 5 SECOND
        WHERE id = ? AND attempt = ? AND status = ? AND next_dispatch_at <= UTC_TIMESTAMP(3)`, [row.id, row.attempt, row.status]);
      if (!reserved.affectedRows) continue;
      let state: Awaited<ReturnType<Queue['getJobState']>>;
      try {
        state = await this.queue!.getJobState(dispatchId(row));
        // RUNNING 缺少 Redis 记录时，由受控恢复命令开启新轮次。
        if (state === 'unknown' && row.status !== 'RUNNING') {
          await this.queue!.add(queueName, { id: row.id, planId: row.planId, attempt: row.attempt }, {
            // 同一业务 attempt 内重试，每批重新持锁并跳过已提交的检查点。
            jobId: dispatchId(row), attempts: 3, backoff: { type: 'exponential', delay: 500 },
            removeOnComplete: { age: 86400 }, removeOnFail: { age: 86400 },
          });
        }
      } catch {
        await this.fail(row, 'DISPATCH_EXHAUSTED');
        this.logger.warn('培训作业派发访问 Redis 失败');
        return;
      }
      if (state === 'failed') {
        const job = await this.queue!.getJob(dispatchId(row));
        await this.fail(row, job?.failedReason === transientFailure ? transientFailure : 'PROCESSING_FAILED');
      } else if (state === 'completed') {
        await this.fail(row, 'INTEGRITY_MISMATCH');
      }
    }
  }

  // 按批次执行发布，区分截止、对账不一致和可重新尝试的处理失败。
  private async run(job: Job<Dispatch>) {
    let reason: Failure;
    try {
      let more = true;
      while (more) more = await this.withJob(job.data, (tx, current) => this.batch(tx, current));
      return;
    } catch (error) {
      if (error instanceof DeadlineReached) reason = 'PUBLISH_DEADLINE_EXCEEDED';
      else if (error instanceof IntegrityMismatch) reason = 'INTEGRITY_MISMATCH';
      else throw processingError(error);
    }
    await this.fail(job.data, reason).catch((error: unknown) => { throw processingError(error); });
  }

  // 与 API 使用一致的锁顺序：先锁计划再锁作业，并核对轮次以隔离旧 Worker。
  private async withJob(ref: Dispatch, operation: (tx: EntityManager, current: Locked) => Promise<boolean>) {
    const db = await this.database.initialize();
    return db.transaction('READ COMMITTED', async (tx) => {
      const [plan] = await tx.query(`SELECT status AS planStatus,template_version_id AS templateVersionId,due_at AS dueAt
        FROM training_plans WHERE id = ? FOR UPDATE`, [ref.planId]);
      if (!plan || plan.planStatus !== 'PUBLISHING') return false;
      const [job]: Locked[] = await tx.query(`SELECT id,plan_id AS planId,status,attempt,expected_count AS expectedCount,
        dispatch_failures AS dispatchFailures
        FROM async_jobs WHERE id = ? AND plan_id = ? AND status IN ${active} FOR UPDATE`, [ref.id, ref.planId]);
      if (!job || job.attempt !== ref.attempt) return false;
      const [clock] = await tx.query('SELECT UTC_TIMESTAMP(3) >= CAST(? AS DATETIME(3)) AS expired', [plan.dueAt]);
      return operation(tx, { ...plan, ...job, expired: clock.expired });
    });
  }

  // 实例、任务和成员检查点在同一批事务内提交。重试跳过已完成的成员。
  private async batch(tx: EntityManager, job: Locked) {
    if (Number(job.expired)) throw new DeadlineReached();
    const tasks: { id: string; stageOrder: number; taskOrder: number }[] = await tx.query(`
      SELECT k.id,s.sort_order AS stageOrder,k.sort_order AS taskOrder FROM template_stages s
      JOIN template_tasks k ON k.stage_id = s.id WHERE s.template_version_id = ? ORDER BY s.sort_order,k.sort_order`,
    [job.templateVersionId]);
    if (!tasks.length) throw new IntegrityMismatch();
    const members: { id: string }[] = await tx.query(`SELECT m.id FROM plan_members m WHERE m.plan_id = ?
      AND NOT EXISTS (SELECT 1 FROM job_items j WHERE j.job_id = ? AND j.item_key = m.id AND j.status = 'SUCCEEDED')
      ORDER BY m.id LIMIT 10`, [job.planId, job.id]);
    await tx.query("UPDATE async_jobs SET status = 'RUNNING', started_at = COALESCE(started_at,UTC_TIMESTAMP(3)) WHERE id = ?", [job.id]);
    if (!members.length) {
      await this.activate(tx, job, tasks.length);
      return false;
    }
    const instances = members.map(({ id }) => ({ id: randomUUID(), memberId: id }));
    await tx.query('INSERT INTO learning_instances (id,plan_member_id,total_count) VALUES ?',
      [instances.map(({ id, memberId }) => [id, memberId, tasks.length])]);
    await tx.query('INSERT INTO learning_tasks (id,instance_id,template_task_id,stage_order,task_order,status) VALUES ?',
      [instances.flatMap(({ id }) => tasks.map((task) => [randomUUID(), id, task.id, task.stageOrder, task.taskOrder,
        task.stageOrder === 1 ? 'READY' : 'LOCKED']))]);
    await tx.query(`INSERT INTO job_items (id,job_id,item_key,status,error_code,updated_at) VALUES ?
      ON DUPLICATE KEY UPDATE status = 'SUCCEEDED', error_code = NULL, updated_at = UTC_TIMESTAMP(3)`,
    [members.map(({ id }) => [randomUUID(), job.id, id, 'SUCCEEDED', null, new Date()])]);
    await tx.query(`UPDATE async_jobs SET success_count =
      (SELECT COUNT(*) FROM job_items WHERE job_id = ? AND status = 'SUCCEEDED'), failed_count = 0 WHERE id = ?`, [job.id, job.id]);
    const [boundary] = await tx.query('SELECT UTC_TIMESTAMP(3) >= CAST(? AS DATETIME(3)) AS expired', [job.dueAt]);
    if (Number(boundary.expired)) throw new DeadlineReached();
    return true;
  }

  // 所有冻结成员和模板任务对账通过后，才在截止前原子激活计划。
  private async activate(tx: EntityManager, job: Locked, taskCount: number) {
    const [counts] = await tx.query(`SELECT
      (SELECT COUNT(*) FROM plan_members WHERE plan_id = ?) AS members,
      (SELECT COUNT(*) FROM job_items WHERE job_id = ? AND status = 'SUCCEEDED') AS succeeded`, [job.planId, job.id]);
    const [incomplete] = await tx.query(`SELECT m.id FROM plan_members m LEFT JOIN learning_instances i ON i.plan_member_id = m.id
      WHERE m.plan_id = ? AND (i.id IS NULL OR i.total_count <> ?
        OR NOT EXISTS (SELECT 1 FROM job_items ji WHERE ji.job_id = ? AND ji.item_key = m.id AND ji.status = 'SUCCEEDED')
        OR (SELECT COUNT(*) FROM learning_tasks lt WHERE lt.instance_id = i.id) <> ?
        OR EXISTS (SELECT 1 FROM learning_tasks lt JOIN template_tasks k ON k.id = lt.template_task_id
          JOIN template_stages s ON s.id = k.stage_id WHERE lt.instance_id = i.id
            AND (s.template_version_id <> ? OR lt.stage_order <> s.sort_order OR lt.task_order <> k.sort_order)))
      LIMIT 1`, [job.planId, taskCount, job.id, taskCount, job.templateVersionId]);
    if (!job.expectedCount || Number(counts.members) !== job.expectedCount || Number(counts.succeeded) !== job.expectedCount || incomplete) {
      throw new IntegrityMismatch();
    }
    const result = await tx.query(`UPDATE training_plans SET status = 'ACTIVE', activated_at = UTC_TIMESTAMP(3), revision = revision + 1
      WHERE id = ? AND UTC_TIMESTAMP(3) < due_at`, [job.planId]);
    if (!result.affectedRows) throw new DeadlineReached();
    await tx.query(`UPDATE async_jobs SET status = 'SUCCEEDED',finished_at = UTC_TIMESTAMP(3),next_dispatch_at = NULL,
      success_count = ?,failed_count = 0,last_error_code = NULL WHERE id = ?`, [job.expectedCount, job.id]);
  }

  // 按当前轮次记录失败，避免旧 Worker 改写重试后的状态。
  private fail(ref: Dispatch, reason: Failure) {
    return this.withJob(ref, async (tx, current) => {
      const expired = Boolean(Number(current.expired));
      if (reason === 'PUBLISH_DEADLINE_EXCEEDED' && !expired) return false;
      if (reason === 'DISPATCH_EXHAUSTED' && !expired) {
        // Redis 可能已接收请求。持锁确认 Worker 尚未开始，才计入本轮派发失败。
        if (current.status === 'RUNNING') return false;
        const failures = current.dispatchFailures + 1;
        await tx.query('UPDATE async_jobs SET dispatch_failures = ? WHERE id = ?', [failures, ref.id]);
        if (failures < maxDispatchFailures) return false;
      }
      const code = expired ? 'PUBLISH_DEADLINE_EXCEEDED' : reason;
      await tx.query("UPDATE training_plans SET status = 'PUBLISH_FAILED',revision = revision + 1 WHERE id = ?", [ref.planId]);
      await tx.query(`UPDATE async_jobs SET status = 'FAILED',last_error_code = ?,finished_at = UTC_TIMESTAMP(3),
        next_dispatch_at = NULL WHERE id = ?`, [code, ref.id]);
      const request = randomUUID();
      await tx.query(`INSERT INTO audit_logs (id,actor_id,action,resource_type,resource_id,request_id,safe_detail,created_at)
        VALUES (?,NULL,'PUBLISH_FAILED','TRAINING_PLAN',?,?,?,UTC_TIMESTAMP(3))`,
      [randomUUID(), ref.planId, request, JSON.stringify({ jobId: ref.id, attempt: ref.attempt, failureReason: code })]);
      return false;
    });
  }
}
