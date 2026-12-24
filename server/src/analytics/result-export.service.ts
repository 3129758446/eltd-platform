import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { conflict, forbidden, jobReadPermission, notFound, OrganizationAccess, validate } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import { ResultExportFilterDto } from './analytics.dto';
import { AnalyticsService } from './analytics.service';

type Scope = Set<string> | null;
export type ExportInput = { filter: ResultExportFilterDto; readDepartments: string[] | null };
export type ExportJob = { id: string; requesterId: string; status: string; attempt: number; input: ExportInput;
  successCount: number; failureReason: string | null; resultFileId: string | null; createdAt: Date; finishedAt: Date | null;
  expiresAt: Date | null; fileName: string | null; fileStatus: string | null };
const jobFields = `j.id,j.requester_id AS requesterId,j.status,j.attempt,j.input_json AS input,j.success_count AS successCount,
  j.last_error_code AS failureReason,j.result_file_id AS resultFileId,j.created_at AS createdAt,j.finished_at AS finishedAt,
  f.expires_at AS expiresAt,f.original_name AS fileName,f.status AS fileStatus`;
const jobs = 'async_jobs j LEFT JOIN files f ON f.id=j.result_file_id';
const recoverable = ['DISPATCH_EXHAUSTED', 'PROCESSING_FAILED'];
const intersect = (left: Scope, right: Scope): Scope => left === null ? right : right === null ? left : new Set([...left].filter((id) => right.has(id)));

@Injectable()
export class ResultExportService {
  constructor(private readonly analytics: AnalyticsService) {}

  async submit(access: OrganizationAccess, dto: ResultExportFilterDto, key: string | undefined, requestId: string) {
    validate(typeof key === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(key), '请提供有效的 Idempotency-Key');
    const { read, allowed } = await this.exportScope(access);
    const filter: ResultExportFilterDto = { planId: dto.planId, deptId: dto.deptId, metric: dto.metric ?? 'ALL' };
    const digest = createHash('sha256').update(JSON.stringify(filter)).digest();
    const [existing]: { digest: Buffer; jobId: string }[] = await access.tx.query(`SELECT payload_hash AS digest,response_ref AS jobId
      FROM idempotency_records WHERE actor_id=? AND command='RESULT_EXPORT' AND resource_key='training' AND idempotency_key=?`,
    [access.actorId, key]);
    if (existing) {
      if (!existing.digest.equals(digest)) throw apiError(409, 'IDEMPOTENCY_KEY_REUSED', '幂等标识已用于不同的筛选条件');
      return { replay: true, receipt: this.receipt(await this.get(access, existing.jobId)) };
    }
    if (!process.env.ELTD_REDIS_URL?.trim()) throw apiError(503, 'QUEUE_UNAVAILABLE', '结果导出队列尚未配置');
    await this.requireCoverage(access, filter, read, allowed);
    const id = randomUUID();
    const input: ExportInput = { filter, readDepartments: read === null ? null : [...read].sort() };
    await access.tx.query(`INSERT INTO async_jobs (id,type,business_key,requester_id,input_json,status,next_dispatch_at,created_at)
      VALUES (?,'RESULT_EXPORT',?,?,?,'QUEUED',UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))`, [id, id, access.actorId, JSON.stringify(input)]);
    await access.tx.query(`INSERT INTO idempotency_records (id,actor_id,command,resource_key,idempotency_key,payload_hash,response_ref,created_at)
      VALUES (?,?,'RESULT_EXPORT','training',?,?,?,UTC_TIMESTAMP(3))`, [randomUUID(), access.actorId, key, digest, id]);
    await recordAudit(access, requestId, 'RESULT_EXPORT_SUBMIT', 'JOB', id, { filter });
    return { replay: false, receipt: { jobId: id, status: 'QUEUED', attempt: 1 } };
  }

  private receipt(job: Pick<ExportJob, 'id' | 'status' | 'attempt'>) {
    return { jobId: job.id, status: job.status, attempt: job.attempt };
  }

  async list(access: OrganizationAccess, { page = 1, pageSize = 20 }: PageDto) {
    const allowed = await this.jobScope(access);
    const visibility = await this.visibility(access, allowed);
    const from = `FROM ${jobs} WHERE j.type='RESULT_EXPORT' AND ${visibility.sql}`;
    const [[{ total }], rows] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total ${from}`, visibility.args),
      access.tx.query(`SELECT ${jobFields} ${from} ORDER BY j.created_at DESC,j.id LIMIT ? OFFSET ?`,
      [...visibility.args, pageSize, (page - 1) * pageSize]),
    ]);
    return { items: (rows as ExportJob[]).map((job) => this.view(job, access.actorId)), total: Number(total), page, pageSize };
  }

  async detail(access: OrganizationAccess, id: string) {
    const allowed = await this.jobScope(access);
    const job = await this.get(access, id);
    await this.requireVisible(access, job, allowed);
    const [clock]: { now: Date }[] = await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now');
    const fileId = job.status === 'SUCCEEDED' && job.fileStatus === 'AVAILABLE' && job.expiresAt && job.expiresAt > clock.now &&
      await this.manifestCovered(access, job.id, allowed) ? job.resultFileId : null;
    return { ...this.view(job, access.actorId), resultFileId: fileId, fileName: fileId ? job.fileName : null };
  }

  async retry(access: OrganizationAccess, id: string, expectedAttempt: number, requestId: string) {
    const { allowed } = await this.exportScope(access);
    const job = await this.get(access, id, true);
    if (job.requesterId !== access.actorId) notFound();
    if (job.attempt !== expectedAttempt || !this.retryable(job) || job.attempt >= 4294967295) conflict('作业不可重试或执行轮次已变更');
    if (!process.env.ELTD_REDIS_URL?.trim()) throw apiError(503, 'QUEUE_UNAVAILABLE', '结果导出队列尚未配置');
    await this.requireCoverage(access, job.input.filter, this.readDepartmentCap(job.input), allowed);
    await access.tx.query(`UPDATE async_jobs SET attempt=attempt+1,status='RETRY_PENDING',started_at=NULL,finished_at=NULL,
      last_error_code=NULL,next_dispatch_at=UTC_TIMESTAMP(3),dispatch_failures=0 WHERE id=?`, [id]);
    await recordAudit(access, requestId, 'RESULT_EXPORT_RETRY', 'JOB', id, { attempt: job.attempt + 1 });
    return this.receipt({ ...job, status: 'RETRY_PENDING', attempt: job.attempt + 1 });
  }

  async requireDownload(access: OrganizationAccess, fileId: string) {
    const allowed = await this.jobScope(access);
    const [job]: ExportJob[] = await access.tx.query(`SELECT ${jobFields} FROM ${jobs}
      WHERE j.type='RESULT_EXPORT' AND j.status='SUCCEEDED' AND j.result_file_id=?`, [fileId]);
    if (!job) notFound();
    if (job.requesterId !== access.actorId) await this.requireVisible(access, job, allowed);
    // 文件不能按行重新裁剪，任一导出员工超出当前授权都拒绝下载。
    if (!await this.manifestCovered(access, job.id, allowed)) forbidden();
  }

  async exportScope(access: OrganizationAccess) {
    const [read, write] = await Promise.all([access.departments('analytics:read'), access.departments('analytics:export')]);
    return { read, allowed: intersect(read, write) };
  }

  async workerScope(access: OrganizationAccess) {
    const [user] = await access.tx.query(`SELECT 1 FROM users u WHERE u.id=? AND u.status='ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM employees e WHERE e.user_id=u.id AND e.status='INACTIVE')`, [access.actorId]);
    if (!user) forbidden();
    return (await this.exportScope(access)).allowed;
  }

  private async jobScope(access: OrganizationAccess) {
    const [{ allowed }, jobs] = await Promise.all([this.exportScope(access), access.departments(jobReadPermission)]);
    return intersect(allowed, jobs);
  }

  readDepartmentCap(input: ExportInput): Scope {
    return input.readDepartments === null ? null : new Set(input.readDepartments);
  }

  async requireCoverage(access: OrganizationAccess, filter: ResultExportFilterDto, read: Scope, allowed: Scope, asOf?: Date) {
    const now = asOf ?? (await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now'))[0].now;
    if (await this.analytics.exportHasOutsideScope(access, filter, now, read, allowed)) forbidden();
  }

  private async get(access: OrganizationAccess, id: string, lock = false) {
    const [job]: ExportJob[] = await access.tx.query(`SELECT ${jobFields} FROM ${jobs}
      WHERE j.id=? AND j.type='RESULT_EXPORT'${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!job) notFound();
    return job;
  }

  private retryable(job: ExportJob) {
    return job.status === 'FAILED' && recoverable.includes(job.failureReason ?? '') && job.attempt < 4294967295;
  }

  private view(job: ExportJob, actorId: string) {
    return { id: job.id, type: 'RESULT_EXPORT', status: job.status, attempt: job.attempt, successCount: job.successCount,
      createdAt: job.createdAt, finishedAt: job.finishedAt, expiresAt: job.expiresAt, failureReason: job.failureReason,
      retryable: job.requesterId === actorId && this.retryable(job) };
  }

  private async visibility(access: OrganizationAccess, allowed: Scope) {
    const ownFilter = { sql: 'j.requester_id=? AND ' + this.completedInScope(allowed), args: [access.actorId, ...(allowed?.size ? [[...allowed]] : [])] };
    if (allowed?.size === 0) return { sql: 'FALSE', args: [] };
    const managed = await access.hasSystemAdmin() ? await access.departmentScope('analytics:export:manage') : undefined;
    if (managed === undefined) return ownFilter;
    const others = intersect(allowed, managed);
    if (others === null) return { sql: '1=1', args: [] };
    if (!others.size) return ownFilter;
    return { sql: `((${ownFilter.sql}) OR (j.status='SUCCEEDED' AND ${this.completedInScope(others)}))`,
      args: [...ownFilter.args, [...others]] };
  }

  private completedInScope(scope: Scope) {
    if (scope === null) return 'TRUE';
    return `(j.status<>'SUCCEEDED' OR (
      (j.success_count=0 OR EXISTS (SELECT 1 FROM result_export_employees re WHERE re.job_id=j.id))
      AND NOT EXISTS (SELECT 1 FROM result_export_employees re JOIN employees e ON e.id=re.employee_id
        WHERE re.job_id=j.id AND e.dept_id NOT IN (?))))`;
  }

  private async requireVisible(access: OrganizationAccess, job: ExportJob, allowed: Scope) {
    const visibility = await this.visibility(access, allowed);
    const [found] = await access.tx.query(`SELECT j.id FROM async_jobs j WHERE j.id=? AND ${visibility.sql}`, [job.id, ...visibility.args]);
    if (!found) notFound();
  }

  private async manifestCovered(access: OrganizationAccess, jobId: string, scope: Scope) {
    if (scope === null) return true;
    if (!scope.size) return false;
    const [visible] = await access.tx.query(`SELECT j.id FROM async_jobs j
      WHERE j.id=? AND j.status='SUCCEEDED' AND ${this.completedInScope(scope)}`, [jobId, [...scope]]);
    return Boolean(visible);
  }
}
