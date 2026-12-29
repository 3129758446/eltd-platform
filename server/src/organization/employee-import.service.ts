// 负责员工导入模板、作业受理、失败报告读取和运行中权限检查。行处理和文件生成由导入 Worker 完成。
import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { Workbook } from 'exceljs';
import { apiError } from '../auth/auth.errors';
import { usableAccount } from '../auth/admin-identity';
import { recordAudit } from '../common/audit';
import { conflict, forbidden, jobReadPermission, notFound, OrganizationAccess, validate } from './organization-access';
import { PageDto } from './organization.dto';
import { importHeader, importSheet } from './employee-import-workbook';

export const importPermission = 'employee:import';
export const importQueueName = 'employee-import';
type Scope = Set<string> | null;
export type ImportInput = { departments: string[] | null };
type ImportJob = { id: string; requesterId: string; requesterName: string; status: string; attempt: number; input: ImportInput;
  fileName: string; expectedCount: number | null; successCount: number; failedCount: number; failureReason: string | null;
  errorFileId: string | null; reportAvailable: number; inputAvailable: number; createdAt: Date; finishedAt: Date | null };

const jobFields = `j.id,j.requester_id AS requesterId,u.display_name AS requesterName,j.status,j.attempt,j.input_json AS input,
  f.original_name AS fileName,j.expected_count AS expectedCount,j.success_count AS successCount,j.failed_count AS failedCount,
  j.last_error_code AS failureReason,j.error_file_id AS errorFileId,
  (e.status='AVAILABLE' AND e.expires_at>UTC_TIMESTAMP(3)) AS reportAvailable,
  (f.status='AVAILABLE' AND f.expires_at>UTC_TIMESTAMP(3)) AS inputAvailable,j.created_at AS createdAt,j.finished_at AS finishedAt`;
const jobs = `async_jobs j JOIN users u ON u.id=j.requester_id JOIN files f ON f.id=j.input_file_id
  LEFT JOIN files e ON e.id=j.error_file_id`;

@Injectable()
export class EmployeeImportService {
  // 计算员工维护、员工导入两个权限同时覆盖的部门。
  async importScope(access: OrganizationAccess) {
    const scope = await access.sharedDepartments('employee:manage', importPermission);
    if (scope?.size === 0) forbidden();
    return scope;
  }

  // 在导入权限范围上叠加作业读取范围。
  private async jobScope(access: OrganizationAccess) {
    const [imports, jobs] = await Promise.all([this.importScope(access), access.departments(jobReadPermission)]);
    return imports === null ? jobs : jobs === null ? imports : new Set([...imports].filter((id) => jobs.has(id)));
  }

  // 生成工作簿模板，并提供授权部门和在用岗位的参照数据。
  async template(access: OrganizationAccess) {
    const scope = await this.importScope(access);
    const [departments, positions]: [{ id: string; name: string }[], { id: string; code: string; name: string }[]] = await Promise.all([
      scope?.size === 0 ? [] : access.tx.query(`SELECT id,name FROM departments WHERE status='ACTIVE'
        ${scope ? 'AND id IN (?)' : ''} ORDER BY name,id`, scope ? [[...scope]] : []),
      access.tx.query("SELECT id,code,name FROM positions WHERE status='ACTIVE' ORDER BY code,id"),
    ]);
    const workbook = new Workbook();
    const input = workbook.addWorksheet(importSheet);
    input.addRow(importHeader);
    input.columns.forEach((column) => { column.width = 40; column.numFmt = '@'; });
    const departmentSheet = workbook.addWorksheet('可用部门');
    departmentSheet.addRows([['部门 ID', '部门名称'], ...departments.map(({ id, name }) => [id, name])]);
    const positionSheet = workbook.addWorksheet('可用岗位');
    positionSheet.addRows([['岗位 ID', '岗位编码', '岗位名称'], ...positions.map(({ id, code, name }) => [id, code, name])]);
    for (const sheet of [departmentSheet, positionSheet]) sheet.columns.forEach((column) => { column.width = 40; });
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  // 校验工作簿用途、归属和幂等键，保存导入范围及作业。
  async submit(access: OrganizationAccess, fileId: string, key: string | undefined, requestId: string) {
    const scope = await this.importScope(access);
    validate(typeof key === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(key), '请提供有效的 Idempotency-Key');
    const digest = createHash('sha256').update(fileId).digest();
    const [receipt]: { digest: Buffer; jobId: string }[] = await access.tx.query(`SELECT payload_hash AS digest,response_ref AS jobId
      FROM idempotency_records WHERE actor_id=? AND command='EMPLOYEE_IMPORT' AND resource_key='employees' AND idempotency_key=?`,
    [access.actorId, key]);
    if (receipt) {
      if (!receipt.digest.equals(digest)) throw apiError(409, 'IDEMPOTENCY_KEY_REUSED', '幂等标识已用于其他文件');
      return { replay: true, receipt: this.receipt(await this.get(access, receipt.jobId, scope)) };
    }
    const [file] = await access.tx.query(`SELECT id FROM files WHERE id=? AND object_key=id AND owner_id=? AND purpose='EMPLOYEE_IMPORT'
      AND status='AVAILABLE' AND expires_at>UTC_TIMESTAMP(3)`, [fileId, access.actorId]);
    if (!file) notFound();
    const [previous] = await access.tx.query("SELECT id FROM async_jobs WHERE type='EMPLOYEE_IMPORT' AND business_key=?", [fileId]);
    const job = previous ? await this.get(access, previous.id, scope) : { id: randomUUID(), status: 'QUEUED', attempt: 1 };
    if (!previous) {
      this.requireQueue();
      const input: ImportInput = { departments: scope === null ? null : [...scope].sort() };
      await access.tx.query(`INSERT INTO async_jobs (id,type,business_key,requester_id,input_json,input_file_id,status,next_dispatch_at,created_at)
        VALUES (?,'EMPLOYEE_IMPORT',?,?,?,?,'QUEUED',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))`,
      [job.id, fileId, access.actorId, JSON.stringify(input), fileId]);
      await recordAudit(access, requestId, 'EMPLOYEE_IMPORT_SUBMIT', 'JOB', job.id, { fileId });
    }
    await access.tx.query(`INSERT INTO idempotency_records (id,actor_id,command,resource_key,idempotency_key,payload_hash,response_ref,created_at)
      VALUES (?,?,'EMPLOYEE_IMPORT','employees',?,?,?,UTC_TIMESTAMP(3))`, [randomUUID(), access.actorId, key, digest, job.id]);
    return { replay: Boolean(previous), receipt: this.receipt(job) };
  }

  // 在当前读取范围内分页查询导入历史。
  async list(access: OrganizationAccess, { page = 1, pageSize = 20 }: PageDto) {
    const scope = await this.jobScope(access);
    if (scope?.size === 0) return { items: [], total: 0, page, pageSize };
    const where = "j.type='EMPLOYEE_IMPORT'" + (scope === null ? '' :
      " AND j.requester_id=? AND JSON_TYPE(JSON_EXTRACT(j.input_json,'$.departments'))='ARRAY'" +
      " AND NOT EXISTS (SELECT 1 FROM JSON_TABLE(j.input_json,'$.departments[*]' COLUMNS (dept CHAR(36) PATH '$')) AS s WHERE s.dept NOT IN (?))");
    const args = scope === null ? [] : [access.actorId, [...scope]];
    const [[{ total }], rows] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total FROM ${jobs} WHERE ${where}`, args),
      access.tx.query(`SELECT ${jobFields} FROM ${jobs} WHERE ${where} ORDER BY j.created_at DESC,j.id LIMIT ? OFFSET ?`,
        [...args, pageSize, (page - 1) * pageSize]),
    ]);
    return { items: (rows as ImportJob[]).map((job) => this.view(access, job, scope)), total: Number(total), page, pageSize };
  }

  // 核对作业可见性，再返回轮次、进度和失败报告。
  async detail(access: OrganizationAccess, id: string) {
    const scope = await this.jobScope(access);
    const job = await this.get(access, id, scope);
    return { ...this.view(access, job, scope), errorFileId: job.reportAvailable && this.covers(scope, job.input) ? job.errorFileId : null };
  }

  // 核对待重试轮次、文件及当前权限，恢复原导入作业。
  async retry(access: OrganizationAccess, id: string, expected: number, requestId: string) {
    const scope = await this.importScope(access);
    const job = await this.get(access, id, scope, true);
    if (job.requesterId !== access.actorId) notFound();
    if (!this.retryable(access, job, scope) || job.attempt !== expected) conflict('作业不可重试或执行轮次已变更');
    this.requireQueue();
    await access.tx.query(`UPDATE async_jobs SET attempt=attempt+1,status='RETRY_PENDING',started_at=NULL,finished_at=NULL,
      last_error_code=NULL,next_dispatch_at=UTC_TIMESTAMP(3),dispatch_failures=0 WHERE id=?`, [id]);
    await recordAudit(access, requestId, 'EMPLOYEE_IMPORT_RETRY', 'JOB', id, { attempt: expected + 1 });
    return this.receipt({ id, status: 'RETRY_PENDING', attempt: expected + 1 });
  }

  // 将报告文件与对应导入作业关联，重新核对读取数据范围。
  async authorizeReport(access: OrganizationAccess, id: string) {
    const scope = await this.jobScope(access);
    const [job]: ImportJob[] = await access.tx.query(`SELECT ${jobFields} FROM ${jobs}
      WHERE j.type='EMPLOYEE_IMPORT' AND j.error_file_id=?`, [id]);
    if (!job || (scope !== null && job.requesterId !== access.actorId)) notFound();
    if (!this.covers(scope, job.input)) forbidden();
  }

  // 按当前账号和业务权限为 Worker 建立导入执行上下文。
  async workerAccess(access: OrganizationAccess, input: ImportInput) {
    const [active] = await access.tx.query(`SELECT u.id FROM users u WHERE u.id=? AND ${usableAccount}`, [access.actorId]);
    if (!active || !this.covers(await this.importScope(access), input)) forbidden();
  }

  // 检查当前部门授权是否覆盖导入作业的数据范围。
  private covers(scope: Scope, input: ImportInput) {
    return scope === null || input.departments !== null && input.departments.every((id) => scope.has(id));
  }

  // 读取指定导入作业，检查访问和范围条件。
  private async get(access: OrganizationAccess, id: string, scope: Scope, lock = false) {
    const [job]: ImportJob[] = await access.tx.query(`SELECT ${jobFields} FROM ${jobs} WHERE j.id=? AND j.type='EMPLOYEE_IMPORT'
      ${lock ? 'FOR UPDATE' : ''}`, [id]);
    if (!job || (scope !== null && job.requesterId !== access.actorId)) notFound();
    if (!this.covers(scope, job.input)) forbidden();
    return job;
  }

  // 在受理或恢复前检查作业队列配置。
  private requireQueue() {
    if (!process.env.ELTD_REDIS_URL?.trim()) throw apiError(503, 'QUEUE_UNAVAILABLE', '员工导入队列尚未配置');
  }

  // 按作业状态和失败原因判断能否再次运行。
  private retryable(access: OrganizationAccess, job: ImportJob, scope: Scope) {
    return job.requesterId === access.actorId && job.status === 'FAILED' && Boolean(job.inputAvailable)
      && job.attempt < 4294967295 && this.covers(scope, job.input)
      && ['DISPATCH_EXHAUSTED', 'PROCESSING_FAILED'].includes(job.failureReason ?? '');
  }

  private receipt({ id, status, attempt }: Pick<ImportJob, 'id' | 'status' | 'attempt'>) {
    return { jobId: id, status, attempt };
  }

  private view(access: OrganizationAccess, job: ImportJob, scope: Scope) {
    return { id: job.id, type: 'EMPLOYEE_IMPORT', requesterName: job.requesterName, fileName: job.fileName, status: job.status,
      attempt: job.attempt, expectedCount: job.expectedCount, successCount: job.successCount, failedCount: job.failedCount,
      failureReason: job.failureReason, createdAt: job.createdAt, finishedAt: job.finishedAt, retryable: this.retryable(access, job, scope) };
  }
}
