// 读取员工工作簿、分批登记导入结果、生成失败报告并清理过期文件。以持久化行检查点支持同一作业恢复。
import { HttpException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { randomUUID } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { EntityManager } from 'typeorm';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { EltdDatabaseService } from '../database/eltd-database.service';
import { eltdFileDirectory } from '../resources/file-directory';
import { clearOrphanedJobFiles, fileObjectName } from '../resources/job-file-cleanup';
import { DurableFileQueue, FileDispatch } from '../training/durable-file-queue';
import { importHeader, importSheet, ImportRow, readEmployeeWorkbook, workbookMime } from './employee-import-workbook';
import { EmployeeImportService, ImportInput, importQueueName } from './employee-import.service';
import { OrganizationAccess } from './organization-access';
import { OrganizationService } from './organization.service';

type Context = { requesterId: string; input: ImportInput; inputFileId: string };
type Failure = { line: number; reason: string };
const reportName = '员工导入失败明细.xlsx';
const labels: Record<string, string> = { INVALID_ROW: '工号、姓名、部门或岗位格式不正确',
  DUPLICATE_EMPLOYEE_NO: '工号已存在', DEPARTMENT_OUTSIDE_SCOPE: '部门超出导入授权', INVALID_ASSIGNMENT: '部门或岗位不存在或已停用' };

@Injectable()
export class EmployeeImportWorker implements OnModuleInit, OnModuleDestroy {
  private readonly queue: DurableFileQueue;
  private readonly logger = new Logger(EmployeeImportWorker.name);
  private interval?: NodeJS.Timeout;
  private cleaning?: Promise<void>;

  constructor(private readonly database: EltdDatabaseService, private readonly employees: OrganizationService,
    private readonly imports: EmployeeImportService) {
    this.queue = new DurableFileQueue(database, 'EMPLOYEE_IMPORT', importQueueName, (ref) => this.run(ref));
  }

  // 启动员工导入队列及周期文件清理。
  onModuleInit() {
    if (!this.queue.start()) return;
    const clean = () => {
      if (!this.cleaning) this.cleaning = this.cleanup().catch(() => this.logger.warn('员工导入文件清理异常'))
        .finally(() => { this.cleaning = undefined; });
    };
    clean();
    this.interval = setInterval(clean, 60 * 60 * 1000);
    this.interval.unref();
  }

  // 停止清理轮询，等待队列与当前清理工作结束。
  async onModuleDestroy() {
    if (this.interval) clearInterval(this.interval);
    await Promise.all([this.queue.stop(), this.cleaning]);
  }

  // 入队时的部门范围是导入上限。每批开始时还会复核发起人的当前权限。
  private async run(ref: FileDispatch) {
    const db = await this.database.initialize();
    let report: { id: string; path: string; size: number } | undefined;
    let committed = false;
    try {
      const initial = await this.current(db.manager, ref);
      if (!initial) return;
      await this.imports.workerAccess(new OrganizationAccess(db.manager, initial.requesterId), initial.input);
      const directory = await eltdFileDirectory(this.database, 'employee-import');
      const [file]: { size: string }[] = await db.query(`SELECT size_bytes AS size FROM files WHERE id=? AND object_key=id
        AND purpose='EMPLOYEE_IMPORT' AND status='AVAILABLE' AND owner_id=?`, [initial.inputFileId, initial.requesterId]);
      if (!file || Number(file.size) > 5 * 1024 * 1024) throw apiError(422, 'IMPORT_INPUT_UNAVAILABLE', '源文件不可用');
      const bytes = await readFile(resolve(directory, initial.inputFileId)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') throw apiError(422, 'IMPORT_INPUT_UNAVAILABLE', '源文件不可用');
        throw error;
      });
      if (bytes.length !== Number(file.size)) throw apiError(422, 'IMPORT_INPUT_UNAVAILABLE', '源文件不可用');
      const rows = await readEmployeeWorkbook(bytes);
      const cap = initial.input.departments === null ? null : new Set(initial.input.departments);
      for (let offset = 0; offset < rows.length; offset += 25) {
        const batch = rows.slice(offset, offset + 25);
        const continued = await db.transaction('READ COMMITTED', async (tx) => {
          const job = await this.current(tx, ref, true);
          if (!job) return false;
          const access = new OrganizationAccess(tx, job.requesterId);
          await this.imports.workerAccess(access, job.input);
          const completed: { item_key: string }[] = await tx.query('SELECT item_key FROM job_items WHERE job_id=? AND item_key IN (?)',
            [ref.id, batch.map((row) => String(row.line))]);
          const seen = new Set(completed.map(({ item_key }) => item_key));
          let added = 0, failed = 0;
          // 新增员工与行检查点一起提交。恢复时按原始 Excel 行号跳过已完成的行。
          for (const row of batch) {
            if (seen.has(String(row.line))) continue;
            const reason = await this.insert(access, row, cap);
            await tx.query('INSERT INTO job_items (id,job_id,item_key,status,error_code,updated_at) VALUES (?,?,?,?,?,UTC_TIMESTAMP(3))',
              [randomUUID(), ref.id, String(row.line), reason ? 'FAILED' : 'SUCCEEDED', reason]);
            if (reason) failed++;
            else added++;
          }
          await tx.query('UPDATE async_jobs SET expected_count=?,success_count=success_count+?,failed_count=failed_count+? WHERE id=?',
            [rows.length, added, failed, ref.id]);
          return true;
        });
        if (!continued) return;
      }
      const failures: Failure[] = await db.query(`SELECT CAST(item_key AS UNSIGNED) AS line,error_code AS reason FROM job_items
        WHERE job_id=? AND status='FAILED' ORDER BY line`, [ref.id]);
      if (failures.length) {
        const workbook = new Workbook();
        const sheet = workbook.addWorksheet('失败明细');
        sheet.addRow(['原行号', ...importHeader, '失败原因']);
        const values = new Map(rows.map(({ line, values }) => [line, values]));
        sheet.addRows(failures.map(({ line, reason }) => [line, ...(values.get(Number(line)) ?? ['', '', '', '']), labels[reason] ?? '该行导入失败']));
        sheet.columns.forEach((column) => { column.width = 34; });
        const correction = workbook.addWorksheet(importSheet);
        correction.addRows([importHeader, ...failures.map(({ line }) => values.get(Number(line)) ?? [])]);
        correction.columns.forEach((column) => { column.width = 40; column.numFmt = '@'; });
        const id = randomUUID();
        const content = Buffer.from(await workbook.xlsx.writeBuffer());
        report = { id, path: resolve(directory, id), size: content.length };
        await writeFile(report.path, content, { flag: 'wx' });
      }
      committed = await db.transaction('READ COMMITTED', async (tx) => {
        const job = await this.current(tx, ref, true);
        if (!job) return false;
        const access = new OrganizationAccess(tx, job.requesterId);
        await this.imports.workerAccess(access, job.input);
        const failed = failures.length;
        const success = rows.length - failed;
        const status = failed === 0 ? 'SUCCEEDED' : success > 0 ? 'PARTIAL_SUCCESS' : 'FAILED';
        if (report) {
          await tx.query(`INSERT INTO files (id,owner_id,object_key,original_name,mime,size_bytes,purpose,status,expires_at)
            VALUES (?,?,?,?,?,?,'ERROR_REPORT','AVAILABLE',UTC_TIMESTAMP(3)+INTERVAL 30 DAY)`,
          [report.id, job.requesterId, report.id, reportName, workbookMime, report.size]);
        }
        await tx.query(`UPDATE async_jobs SET status=?,last_error_code=?,error_file_id=?,next_dispatch_at=NULL,finished_at=UTC_TIMESTAMP(3)
          WHERE id=?`, [status, status === 'FAILED' ? 'IMPORT_ROWS_INVALID' : null, report?.id ?? null, ref.id]);
        await recordAudit(access, randomUUID(), 'EMPLOYEE_IMPORT_FINISH', 'JOB', ref.id, { status, success, failed, attempt: ref.attempt });
        return true;
      });
    } catch (error) {
      const reason = error instanceof HttpException
        ? error.getStatus() === 403 ? 'IMPORT_PERMISSION_CHANGED' : error.getStatus() === 422 ? 'IMPORT_INPUT_UNAVAILABLE' : 'PROCESSING_FAILED'
        : 'PROCESSING_FAILED';
      await this.queue.fail(ref, reason);
    } finally {
      if (report && !committed) {
        const registered = await db.query('SELECT id FROM files WHERE id=?', [report.id]).catch(() => undefined);
        if (registered && !registered.length) await unlink(report.path).catch(() => undefined);
      }
    }
  }

  // 只加载当前正在运行的执行轮次，写入阶段同时按组织锁规则核对作业。
  private async current(tx: EntityManager, ref: FileDispatch, lock = false): Promise<Context | undefined> {
    if (lock) await tx.query('SELECT id FROM organization_write_lock WHERE id=1 FOR UPDATE');
    const [job]: Context[] = await tx.query(`SELECT requester_id AS requesterId,input_json AS input,input_file_id AS inputFileId
      FROM async_jobs WHERE id=? AND type='EMPLOYEE_IMPORT' AND attempt=? AND status='RUNNING'${lock ? ' FOR UPDATE' : ''}`, [ref.id, ref.attempt]);
    return job;
  }

  // 验证当前行的部门范围和数据，再复用组织服务创建员工，转换预期的行级错误。
  private async insert(access: OrganizationAccess, row: ImportRow, cap: Set<string> | null) {
    if (!row.employee) return 'INVALID_ROW';
    if (cap && !cap.has(row.employee.deptId)) return 'DEPARTMENT_OUTSIDE_SCOPE';
    try {
      await this.employees.createEmployee(access, row.employee, 'DUPLICATE_EMPLOYEE_NO');
      return null;
    } catch (error) {
      if (!(error instanceof HttpException)) throw error;
      const response = error.getResponse() as { data?: { reason?: string } };
      if (response.data?.reason === 'DUPLICATE_EMPLOYEE_NO') return 'DUPLICATE_EMPLOYEE_NO';
      if ([404, 409, 422].includes(error.getStatus())) return 'INVALID_ASSIGNMENT';
      throw error;
    }
  }

  // 清理过期导入源文件、报告及未登记对象。
  private async cleanup() {
    const db = await this.database.initialize();
    const dir = await eltdFileDirectory(this.database, 'employee-import');
    let after = '';
    for (;;) {
      const files: { id: string }[] = await db.query(`SELECT f.id FROM files f WHERE f.id>? AND f.object_key=f.id
        AND f.purpose IN ('EMPLOYEE_IMPORT','ERROR_REPORT') AND f.status IN ('AVAILABLE','BLOCKED') AND f.expires_at<=UTC_TIMESTAMP(3)
        AND NOT EXISTS (SELECT 1 FROM async_jobs j WHERE j.input_file_id=f.id AND j.type='EMPLOYEE_IMPORT'
          AND j.status IN ('QUEUED','RETRY_PENDING','RUNNING')) ORDER BY f.id LIMIT 100`, [after]);
      if (!files.length) break;
      after = files[files.length - 1].id;
      for (const { id } of files) {
        if (!fileObjectName.test(id)) continue;
        try { await unlink(resolve(dir, id)); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') continue; }
        await db.query("UPDATE files SET status='EXPIRED' WHERE id=? AND expires_at<=UTC_TIMESTAMP(3)", [id]);
      }
    }
    await clearOrphanedJobFiles(db, dir);
  }
}
