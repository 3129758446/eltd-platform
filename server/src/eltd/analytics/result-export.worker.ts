import { HttpException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { mkdir, open, opendir, rename, stat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { EltdDatabaseService } from '../database/eltd-database.service';
import { forbidden, OrganizationAccess } from '../organization/organization-access';
import { eltdFileDirectory } from '../resources/file-directory';
import { publishConnection } from '../training/publish-queue';
import { AnalyticsService } from './analytics.service';
import { ExportInput, ResultExportService } from './result-export.service';

type Dispatch = { id: string; attempt: number };
type DispatchRow = Dispatch & { status: 'QUEUED' | 'RETRY_PENDING' | 'RUNNING'; dispatchFailures: number };
type Context = Dispatch & { requesterId: string; input: ExportInput };
export const exportQueueName = 'training-result-export';
const active = "('QUEUED','RETRY_PENDING','RUNNING')";
const waiting = "('QUEUED','RETRY_PENDING')";
const dispatchId = ({ id, attempt }: Dispatch) => `${id}-${attempt}`;
const filename = '培训结果.csv';
const maxRows = 50000;
const objectName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const orphanAge = 24 * 60 * 60 * 1000;
const header = ['培训计划', '员工姓名', '冻结部门', '已完成任务', '任务总数', '结果状态', '培训截止（UTC）', '审核截止（UTC）', '统计时间（UTC）'];
const labels: Record<string, string> = { GRADUATED: '已结业', IN_PROGRESS: '进行中', NOT_RECORDED: '暂无结果',
  OVERDUE_REVIEW_OPEN: '逾期 · 审核窗口开放', OVERDUE_AWAITING_ARCHIVE: '逾期 · 待归档', NOT_GRADUATED: '已归档未结业' };

function csvLine(values: (string | number | null)[]) {
  return values.map((value) => {
    let cell = String(value ?? '');
    // 字符串单元格即使含前导空白也不能被表格程序当成公式。
    if (typeof value === 'string' && /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(cell)) cell = "'" + cell;
    return '"' + cell.replace(/"/g, '""') + '"';
  }).join(',') + '\r\n';
}

@Injectable()
export class ResultExportWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ResultExportWorker.name);
  private queue?: Queue<Dispatch>;
  private worker?: Worker<Dispatch>;
  private interval?: NodeJS.Timeout;
  private dispatching?: Promise<void>;
  private cleaning?: Promise<void>;
  private nextCleanup = 0;

  constructor(private readonly database: EltdDatabaseService, private readonly analytics: AnalyticsService,
    private readonly exports: ResultExportService) {}

  onModuleInit() {
    const url = process.env.ELTD_REDIS_URL?.trim();
    const enabled = process.env.ELTD_PUBLISH_WORKER_ENABLED ?? String(process.env.NODE_ENV !== 'production');
    if (!url || enabled !== 'true') return;
    const connection = publishConnection(url);
    const prefix = process.env.ELTD_MYSQL_DATABASE?.trim();
    this.queue = new Queue<Dispatch>(exportQueueName, { prefix,
      connection: { ...connection, maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 2500 } });
    this.worker = new Worker<Dispatch>(exportQueueName, (job) => this.generate(job.data), {
      prefix, connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1,
    });
    this.queue.on('error', () => this.logger.warn('结果导出队列连接异常'));
    this.worker.on('error', () => this.logger.warn('结果导出 Worker 连接异常'));
    const scan = () => {
      if (!this.dispatching) {
        this.dispatching = this.poll().catch(() => this.logger.warn('结果导出扫描异常')).finally(() => { this.dispatching = undefined; });
      }
      if (!this.cleaning && Date.now() >= this.nextCleanup) {
        this.nextCleanup = Date.now() + 60 * 60 * 1000;
        this.cleaning = this.cleanup().catch(() => this.logger.warn('结果导出文件清理异常')).finally(() => { this.cleaning = undefined; });
      }
    };
    scan();
    this.interval = setInterval(scan, 1000);
    this.interval.unref();
  }

  async onModuleDestroy() {
    if (this.interval) clearInterval(this.interval);
    await Promise.all([this.dispatching, this.cleaning]);
    await this.worker?.close();
    await this.queue?.close();
  }

  private async poll() {
    const db = await this.database.initialize();
    const rows: DispatchRow[] = await db.query(`SELECT id,attempt,status,dispatch_failures AS dispatchFailures FROM async_jobs WHERE type='RESULT_EXPORT'
      AND status IN ${active} AND next_dispatch_at<=UTC_TIMESTAMP(3) ORDER BY next_dispatch_at,id LIMIT 50`);
    for (const row of rows) {
      const claimed = await db.query(`UPDATE async_jobs SET next_dispatch_at=UTC_TIMESTAMP(3)+INTERVAL 5 SECOND
        WHERE id=? AND attempt=? AND status=? AND next_dispatch_at<=UTC_TIMESTAMP(3)`, [row.id, row.attempt, row.status]);
      if (!claimed.affectedRows) continue;
      let state: string;
      try {
        state = await this.queue!.getJobState(dispatchId(row));
        if (state === 'unknown' && row.status !== 'RUNNING') {
          await this.queue!.add(exportQueueName, { id: row.id, attempt: row.attempt }, {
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

  private async generate(ref: Dispatch) {
    const db = await this.database.initialize();
    // BullMQ 可能重投失联任务。每个数据库轮次只允许一次领取，恢复必须递增轮次。
    const claimed = await db.query(`UPDATE async_jobs SET status='RUNNING',started_at=UTC_TIMESTAMP(3),dispatch_failures=0,
      next_dispatch_at=UTC_TIMESTAMP(3)+INTERVAL 5 SECOND WHERE id=? AND attempt=? AND type='RESULT_EXPORT'
      AND status IN ${waiting}`, [ref.id, ref.attempt]);
    if (!claimed.affectedRows) return;
    const fileId = randomUUID();
    let target: string | undefined;
    let temporary: string | undefined;
    let renamed = false;
    let committed = false;
    try {
      const directory = await eltdFileDirectory(this.database, true);
      await mkdir(directory, { recursive: true });
      target = resolve(directory, fileId);
      temporary = target + '.part';
      const file = await open(temporary, 'wx');
      const employees = new Set<string>();
      let count = 0;
      let asOf: Date | undefined;
      try {
        asOf = await db.transaction('REPEATABLE READ', async (tx) => {
          const [job]: Context[] = await tx.query(`SELECT id,attempt,requester_id AS requesterId,input_json AS input FROM async_jobs
            WHERE id=? AND attempt=? AND status='RUNNING'`, [ref.id, ref.attempt]);
          if (!job) return;
          const access = new OrganizationAccess(tx, job.requesterId);
          const allowed = await this.exports.workerScope(access);
          const scope = this.exports.readDepartmentCap(job.input);
          const [clock]: { now: Date }[] = await tx.query('SELECT UTC_TIMESTAMP(3) AS now');
          await this.exports.requireCoverage(access, job.input.filter, scope, allowed, clock.now);
          await file.writeFile('\uFEFF' + csvLine(header));
          // 同一数据库快照内按任务成员 ID 翻页，避免排序变化造成导出重复或遗漏。
          let after: string | null = null;
          for (;;) {
            const rows = await this.analytics.exportRows(access, job.input.filter, scope, clock.now, after);
            if (!rows.length) break;
            count += rows.length;
            if (count > maxRows) throw apiError(422, 'EXPORT_LIMIT_EXCEEDED', '请缩小筛选范围后再导出');
            for (const row of rows) employees.add(row.employeeId);
            await file.writeFile(rows.map((row) => csvLine([row.planName, row.employeeName, row.deptSnapshotName,
              row.completedCount, row.totalCount, labels[row.memberState] ?? row.memberState,
              row.dueAt.toISOString(), row.reviewUntil.toISOString(), clock.now.toISOString()])).join(''));
            after = rows[rows.length - 1].id;
          }
          return clock.now;
        });
      } finally { await file.close(); }
      if (!asOf) return;
      const size = (await stat(temporary)).size;
      const source = temporary, destination = target;
      committed = await db.transaction('READ COMMITTED', async (tx) => {
        // 组织写锁保护生成后的最后一次授权检查。与作业锁一同使用，旧轮次无法发布文件。
        await tx.query('SELECT id FROM organization_write_lock WHERE id=1 FOR UPDATE');
        const [job]: Context[] = await tx.query(`SELECT id,attempt,requester_id AS requesterId,input_json AS input FROM async_jobs
          WHERE id=? AND attempt=? AND status='RUNNING' FOR UPDATE`, [ref.id, ref.attempt]);
        if (!job) return false;
        const access = new OrganizationAccess(tx, job.requesterId);
        const allowed = await this.exports.workerScope(access);
        const ids = [...employees];
        for (let offset = 0; offset < ids.length; offset += 500) {
          const batch = ids.slice(offset, offset + 500);
          if (allowed !== null) {
            if (!allowed.size) forbidden();
            const [{ total }] = await tx.query('SELECT COUNT(*) AS total FROM employees WHERE id IN (?) AND dept_id IN (?)', [batch, [...allowed]]);
            if (Number(total) !== batch.length) forbidden();
          }
          await tx.query('INSERT INTO result_export_employees (job_id,employee_id) VALUES ?', [batch.map((id) => [ref.id, id])]);
        }
        await rename(source, destination);
        renamed = true;
        await tx.query(`INSERT INTO files (id,owner_id,object_key,original_name,mime,size_bytes,purpose,status,expires_at)
          VALUES (?,?,?,?,'text/csv',?,'RESULT_EXPORT','AVAILABLE',UTC_TIMESTAMP(3)+INTERVAL 30 DAY)`,
        [fileId, job.requesterId, fileId, filename, size]);
        await tx.query(`UPDATE async_jobs SET status='SUCCEEDED',result_file_id=?,expected_count=?,success_count=?,
          finished_at=UTC_TIMESTAMP(3),next_dispatch_at=NULL WHERE id=?`, [fileId, count, count, ref.id]);
        await recordAudit(access, randomUUID(), 'RESULT_EXPORT_SUCCEED', 'JOB', ref.id, { count, attempt: ref.attempt, asOf });
        return true;
      });
    } catch (error) {
      const reason = error instanceof HttpException && error.getStatus() === 403 ? 'EXPORT_PERMISSION_CHANGED' :
        error instanceof HttpException && error.getStatus() === 422 ? 'EXPORT_LIMIT_EXCEEDED' : 'PROCESSING_FAILED';
      await this.fail(ref, reason);
    } finally {
      if (temporary) await unlink(temporary).catch(() => undefined);
      if (renamed && target && !committed) {
        // 提交回执断开时保留已登记文件，不能把数据库已经承诺给用户的结果删掉。
        const registered = await db.query('SELECT id FROM files WHERE id=?', [fileId]).catch(() => undefined);
        if (registered && !registered.length) await unlink(target).catch(() => undefined);
      }
    }
  }

  private async fail(ref: Dispatch, reason: string) {
    const db = await this.database.initialize();
    await db.query(`UPDATE async_jobs SET status='FAILED',last_error_code=?,finished_at=UTC_TIMESTAMP(3),next_dispatch_at=NULL
      WHERE id=? AND attempt=? AND type='RESULT_EXPORT' AND status IN ${active}`, [reason, ref.id, ref.attempt]);
  }

  private async cleanup() {
    const db = await this.database.initialize();
    const directory = await eltdFileDirectory(this.database, true);
    const [{ cutoff: expiredThrough }]: { cutoff: Date }[] = await db.query('SELECT UTC_TIMESTAMP(3) AS cutoff');
    let after = '';
    // 逐页越过暂时删不掉的对象，下次扫描仍会重试这些对象。
    for (;;) {
      const expired: { id: string }[] = await db.query(`SELECT id FROM files WHERE purpose='RESULT_EXPORT'
        AND status IN ('AVAILABLE','BLOCKED') AND object_key=id AND expires_at<=? AND id>? ORDER BY id LIMIT 100`, [expiredThrough, after]);
      if (!expired.length) break;
      after = expired[expired.length - 1].id;
      for (const { id } of expired) {
        if (!objectName.test(id)) continue;
        try { await unlink(resolve(directory, id)); }
        catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) continue; }
        await db.query(`UPDATE files SET status='EXPIRED' WHERE id=? AND purpose='RESULT_EXPORT'
          AND status IN ('AVAILABLE','BLOCKED') AND expires_at<=?`, [id, expiredThrough]);
      }
    }
    const entries = await opendir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!entries) return;
    const cutoff = Date.now() - orphanAge;
    for await (const entry of entries) {
      const id = entry.name.replace(/\.part$/, '');
      if (!entry.isFile() || !objectName.test(id)) continue;
      const path = resolve(directory, entry.name);
      const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!info || info.mtimeMs > cutoff) continue;
      // 进程硬退出可能留下未登记对象。与结果登记共用写锁，防止清理正在提交的文件。
      await db.transaction('READ COMMITTED', async (tx) => {
        const [known] = await tx.query('SELECT id FROM files WHERE id=?', [id]);
        if (known) return;
        await tx.query('SELECT id FROM organization_write_lock WHERE id=1 FOR UPDATE');
        const [registered] = await tx.query('SELECT id FROM files WHERE id=?', [id]);
        if (!registered) await unlink(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
      });
    }
  }
}
