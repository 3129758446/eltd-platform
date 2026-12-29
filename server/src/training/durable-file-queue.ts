// 为员工导入和结果导出共用 MySQL 作业状态与 BullMQ 派发机制。具体业务处理由各自 Worker 提供。
import { Logger } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { EltdDatabaseService } from '../database/eltd-database.service';
import { publishConnection } from './publish-queue';

export type FileDispatch = { id: string; attempt: number };
type DispatchRow = FileDispatch & { status: 'QUEUED' | 'RETRY_PENDING' | 'RUNNING'; dispatchFailures: number };
type FileJobKind = 'RESULT_EXPORT' | 'EMPLOYEE_IMPORT';
const active = "('QUEUED','RETRY_PENDING','RUNNING')";
const waiting = "('QUEUED','RETRY_PENDING')";
const dispatchId = ({ id, attempt }: FileDispatch) => `${id}-${attempt}`;

export class DurableFileQueue {
  private queue?: Queue<FileDispatch>;
  private worker?: Worker<FileDispatch>;
  private timer?: NodeJS.Timeout;
  private dispatching?: Promise<void>;
  private readonly logger: Logger;

  constructor(private readonly database: EltdDatabaseService, private readonly kind: FileJobKind, private readonly name: string,
    private readonly run: (ref: FileDispatch) => Promise<void>) {
    this.logger = new Logger(name);
  }

  // 连接队列，接入业务处理函数，并安排数据库轮询。
  start() {
    const url = process.env.ELTD_REDIS_URL?.trim();
    const enabled = process.env.ELTD_PUBLISH_WORKER_ENABLED ?? String(process.env.NODE_ENV !== 'production');
    if (!url || enabled !== 'true') return false;
    const connection = publishConnection(url);
    const prefix = process.env.ELTD_MYSQL_DATABASE?.trim();
    this.queue = new Queue<FileDispatch>(this.name, { prefix,
      connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 2500 } });
    this.worker = new Worker<FileDispatch>(this.name, async (job) => {
      if (await this.claim(job.data)) await this.run(job.data);
    }, { prefix, connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1 });
    this.queue.on('error', () => this.logger.warn('文件作业队列连接异常'));
    this.worker.on('error', () => this.logger.warn('文件作业 Worker 连接异常'));
    const scan = () => {
      if (!this.dispatching) this.dispatching = this.poll().catch(() => this.logger.warn('文件作业扫描异常'))
        .finally(() => { this.dispatching = undefined; });
    };
    scan();
    this.timer = setInterval(scan, 1000);
    this.timer.unref();
    return true;
  }

  // 停止轮询，等待在途派发结束并关闭队列。
  async stop() {
    if (this.timer) clearInterval(this.timer);
    await this.dispatching;
    await this.worker?.close();
    await this.queue?.close();
  }

  // 按持久化状态和执行轮次领取待处理作业。
  private async claim(ref: FileDispatch) {
    const db = await this.database.initialize();
    // BullMQ 重投失联任务时，数据库只允许每个轮次领取一次。
    const result = await db.query(`UPDATE async_jobs SET status='RUNNING',started_at=UTC_TIMESTAMP(3),dispatch_failures=0,
      next_dispatch_at=UTC_TIMESTAMP(3)+INTERVAL 5 SECOND WHERE id=? AND attempt=? AND type=? AND status IN ${waiting}`,
    [ref.id, ref.attempt, this.kind]);
    return Boolean(result.affectedRows);
  }

  // 仅在当前轮次仍匹配时写入作业失败状态。
  async fail(ref: FileDispatch, reason: string) {
    const db = await this.database.initialize();
    await db.query(`UPDATE async_jobs SET status='FAILED',last_error_code=?,finished_at=UTC_TIMESTAMP(3),next_dispatch_at=NULL
      WHERE id=? AND attempt=? AND type=? AND status IN ${active}`, [reason, ref.id, ref.attempt, this.kind]);
  }

  // MySQL 持久化作业状态。领取下一次检查时间后才访问 Redis，避免多个 Worker 重复派发。
  private async poll() {
    const db = await this.database.initialize();
    const rows: DispatchRow[] = await db.query(`SELECT id,attempt,status,dispatch_failures AS dispatchFailures FROM async_jobs WHERE type='${this.kind}'
      AND status IN ${active} AND next_dispatch_at<=UTC_TIMESTAMP(3) ORDER BY next_dispatch_at,id LIMIT 50`);
    for (const row of rows) {
      const claimed = await db.query(`UPDATE async_jobs SET next_dispatch_at=UTC_TIMESTAMP(3)+INTERVAL 5 SECOND
        WHERE id=? AND attempt=? AND status=? AND next_dispatch_at<=UTC_TIMESTAMP(3)`, [row.id, row.attempt, row.status]);
      if (!claimed.affectedRows) continue;
      let state: string;
      try {
        state = await this.queue!.getJobState(dispatchId(row));
        if (state === 'unknown' && row.status !== 'RUNNING') {
          await this.queue!.add(this.name, { id: row.id, attempt: row.attempt }, {
            jobId: dispatchId(row), attempts: 1, removeOnComplete: { age: 86400 }, removeOnFail: { age: 86400 },
          });
        }
      } catch {
        // 只有尚未确认执行的作业累积派发错误。Redis 暂时失联不直接终止正在生成的文件。
        await db.query(`UPDATE async_jobs SET status=IF(dispatch_failures>=2,'FAILED',status),
          last_error_code=IF(dispatch_failures>=2,'DISPATCH_EXHAUSTED',last_error_code),
          finished_at=IF(dispatch_failures>=2,UTC_TIMESTAMP(3),finished_at),
          next_dispatch_at=IF(dispatch_failures>=2,NULL,next_dispatch_at),dispatch_failures=dispatch_failures+1
          WHERE id=? AND attempt=? AND status IN ${waiting}`, [row.id, row.attempt]);
        break;
      }
      const redisTerminal = state === 'failed' || state === 'completed';
      const interrupted = row.status === 'RUNNING' && (state === 'unknown' || redisTerminal);
      if (interrupted && row.attempt < 3) {
        await db.query(`UPDATE async_jobs SET status='RETRY_PENDING',attempt=attempt+1,started_at=NULL,
          dispatch_failures=0,next_dispatch_at=UTC_TIMESTAMP(3) WHERE id=? AND attempt=? AND status='RUNNING'`, [row.id, row.attempt]);
      } else if (interrupted || redisTerminal) {
        await this.fail(row, 'PROCESSING_FAILED');
      } else if (row.status !== 'RUNNING' && row.dispatchFailures > 0) {
        // Redis 已确认存在派发记录，后续故障应重新计算连续失败次数。
        await db.query(`UPDATE async_jobs SET dispatch_failures=0 WHERE id=? AND attempt=?
          AND status IN ${waiting} AND dispatch_failures>0`, [row.id, row.attempt]);
      }
    }
  }

}
