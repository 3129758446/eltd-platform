// 处理统计结果生成、文件登记和过期清理。生成及登记均按作业轮次和实时授权校验。
import { HttpException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, stat, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { EltdDatabaseService } from '../database/eltd-database.service';
import { forbidden, OrganizationAccess } from '../organization/organization-access';
import { eltdFileDirectory } from '../resources/file-directory';
import { clearOrphanedJobFiles, fileObjectName } from '../resources/job-file-cleanup';
import { DurableFileQueue, FileDispatch } from '../training/durable-file-queue';
import { AnalyticsService } from './analytics.service';
import { ExportInput, ResultExportService } from './result-export.service';

type Context = FileDispatch & { requesterId: string; input: ExportInput };
export const exportQueueName = 'training-result-export';
const filename = '培训结果.csv';
const maxRows = 50000;
const header = ['培训计划', '员工姓名', '冻结部门', '已完成任务', '任务总数', '结果状态', '培训截止（UTC）', '审核截止（UTC）', '统计时间（UTC）'];
const labels: Record<string, string> = { GRADUATED: '已结业', IN_PROGRESS: '进行中', NOT_RECORDED: '暂无结果',
  OVERDUE_REVIEW_OPEN: '逾期 · 审核窗口开放', OVERDUE_AWAITING_ARCHIVE: '逾期 · 待归档', NOT_GRADUATED: '已归档未结业' };

// 将字段编码为 CSV，处理表格可能将内容解析为公式的情况。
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
  private readonly queue: DurableFileQueue;
  private interval?: NodeJS.Timeout;
  private cleaning?: Promise<void>;

  constructor(private readonly database: EltdDatabaseService, private readonly analytics: AnalyticsService,
    private readonly resultExports: ResultExportService) {
    this.queue = new DurableFileQueue(database, 'RESULT_EXPORT', exportQueueName, (ref) => this.generate(ref));
  }

  // 启动结果导出队列及过期文件清理轮询。
  onModuleInit() {
    if (!this.queue.start()) return;
    const clean = () => {
      if (!this.cleaning) this.cleaning = this.cleanup().catch(() => this.logger.warn('结果导出文件清理异常'))
        .finally(() => { this.cleaning = undefined; });
    };
    clean();
    this.interval = setInterval(clean, 60 * 60 * 1000);
    this.interval.unref();
  }

  // 停止清理轮询，并等待作业队列和清理任务结束。
  async onModuleDestroy() {
    if (this.interval) clearInterval(this.interval);
    await Promise.all([this.queue.stop(), this.cleaning]);
  }

  // 用一致性快照生成导出文件，提交文件记录前再校验范围与执行轮次。
  private async generate(ref: FileDispatch) {
    const db = await this.database.initialize();
    const fileId = randomUUID();
    let target: string | undefined;
    let temporary: string | undefined;
    let renamed = false;
    let committed = false;
    try {
      const directory = await eltdFileDirectory(this.database, 'result-exports');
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
          const allowed = await this.resultExports.workerScope(access);
          const scope = this.resultExports.readDepartmentCap(job.input);
          const [clock]: { now: Date }[] = await tx.query('SELECT UTC_TIMESTAMP(3) AS now');
          await this.resultExports.requireCoverage(access, job.input.filter, scope, allowed, clock.now);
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
        const allowed = await this.resultExports.workerScope(access);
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
      await this.queue.fail(ref, reason);
    } finally {
      if (temporary) await unlink(temporary).catch(() => undefined);
      if (renamed && target && !committed) {
        // 提交回执断开时保留已登记文件，不能把数据库已经承诺给用户的结果删掉。
        const registered = await db.query('SELECT id FROM files WHERE id=?', [fileId]).catch(() => undefined);
        if (registered && !registered.length) await unlink(target).catch(() => undefined);
      }
    }
  }

  // 清理已过期的结果文件和符合条件的孤立对象。
  private async cleanup() {
    const db = await this.database.initialize();
    const directory = await eltdFileDirectory(this.database, 'result-exports');
    const [{ cutoff: expiredThrough }]: { cutoff: Date }[] = await db.query('SELECT UTC_TIMESTAMP(3) AS cutoff');
    let after = '';
    // 逐页越过暂时删不掉的对象，下次扫描仍会重试这些对象。
    for (;;) {
      const expired: { id: string }[] = await db.query(`SELECT id FROM files WHERE purpose='RESULT_EXPORT'
        AND status IN ('AVAILABLE','BLOCKED') AND object_key=id AND expires_at<=? AND id>? ORDER BY id LIMIT 100`, [expiredThrough, after]);
      if (!expired.length) break;
      after = expired[expired.length - 1].id;
      for (const { id } of expired) {
        if (!fileObjectName.test(id)) continue;
        try { await unlink(resolve(directory, id)); }
        catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) continue; }
        await db.query(`UPDATE files SET status='EXPIRED' WHERE id=? AND purpose='RESULT_EXPORT'
          AND status IN ('AVAILABLE','BLOCKED') AND expires_at<=?`, [id, expiredThrough]);
      }
    }
    await clearOrphanedJobFiles(db, directory);
  }
}
