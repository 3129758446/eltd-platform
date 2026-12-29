// 处理文件用途授权、上传落盘、元数据和下载。下载每次都按调用者与关联资源的当前关系判断。
import { HttpException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, resolve, win32 } from 'node:path';
import { EltdDatabaseService } from '../database/eltd-database.service';
import { ResultExportService } from '../analytics/result-export.service';
import { profileReadScope } from '../learning/profile-access';
import { EmployeeImportService, importPermission } from '../organization/employee-import.service';
import { readEmployeeWorkbook, workbookMime } from '../organization/employee-import-workbook';
import { OrganizationAccess, OrganizationTransactions, forbidden, notFound, validate } from '../organization/organization-access';
import { COURSE_MANAGE_PERMISSION, COURSE_PUBLISH_PERMISSION } from './course-files';
import { eltdFileDirectory } from './file-directory';

export const maxUploadBytes = 5 * 1024 * 1024;

export type UploadedAttachment = { originalname: string; mimetype: string; buffer: Buffer };
export type FileUploadPurpose = 'COURSE_RESOURCE' | 'PRACTICE_ATTACHMENT' | 'EMPLOYEE_IMPORT';
type DownloadRow = {
  objectKey: string; ownerId: string; originalName: string; sizeBytes: number | string; mime: string;
  purpose: FileUploadPurpose | 'RESULT_EXPORT' | 'ERROR_REPORT'; status: 'AVAILABLE';
};

// 核对允许的文件内容类型，避免只凭文件名判断格式。
function validType(extension: string, mime: string, bytes: Buffer) {
  if (extension === '.pdf' && mime === 'application/pdf') {
    return /^%PDF-[12]\.\d/.test(bytes.subarray(0, 8).toString('ascii'))
      && bytes.subarray(-1024).toString('ascii').trimEnd().endsWith('%%EOF');
  }
  if (extension === '.png' && mime === 'image/png') {
    return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      && bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'));
  }
  return ['.jpg', '.jpeg'].includes(extension) && mime === 'image/jpeg'
    && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) && bytes.subarray(-2).equals(Buffer.from('ffd9', 'hex'));
}

@Injectable()
export class EltdFileService {
  constructor(private readonly work: OrganizationTransactions, private readonly database: EltdDatabaseService,
    private readonly exports: ResultExportService, private readonly imports: EmployeeImportService) {}

  // 按已知用途校验对应业务的上传资格。
  async authorizeUpload(access: OrganizationAccess, purpose?: FileUploadPurpose) {
    if (purpose === 'EMPLOYEE_IMPORT') { await this.imports.importScope(access); return; }
    if (purpose !== 'PRACTICE_ATTACHMENT' && await access.hasAll(COURSE_MANAGE_PERMISSION) && await this.hasResourceRead(access)) return;
    if (purpose !== 'COURSE_RESOURCE' && await this.isEmployee(access)) return;
    if (purpose === undefined && await access.departmentScope(importPermission) !== undefined) {
      await this.imports.importScope(access);
      return;
    }
    forbidden();
  }

  // 校验文件与用途后保存文件和元数据，出错时按持久化结果清理。
  async upload(authorization: string | undefined, file: UploadedAttachment | undefined, purpose: FileUploadPurpose) {
    validate(file && file.buffer.length > 0 && file.buffer.length <= maxUploadBytes, '请选择不超过 5 MiB 的文件');
    const utf8 = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const originalName = basename(win32.basename(utf8.includes('\uFFFD') ? file.originalname : utf8)).replace(/[\x00-\x1f\x7f]/g, '').trim();
    const mime = file.mimetype.toLowerCase();
    validate(originalName.length > 0 && [...originalName].length <= 255, '文件名称不符合要求');
    const extension = extname(originalName).toLowerCase();
    if (purpose === 'EMPLOYEE_IMPORT') {
      await this.work.run(authorization, false, (access) => this.authorizeUpload(access, purpose));
      validate(extension === '.xlsx' && [workbookMime, 'application/octet-stream'].includes(mime), '请选择 XLSX 文件');
      await readEmployeeWorkbook(file.buffer);
    } else validate(validType(extension, mime, file.buffer), '仅支持格式匹配的 PDF、PNG 和 JPEG');
    const fileMime = purpose === 'EMPLOYEE_IMPORT' ? workbookMime : mime;
    const id = randomUUID();
    const directory = await eltdFileDirectory(this.database, purpose === 'EMPLOYEE_IMPORT' ? 'employee-import' : undefined);
    const target = resolve(directory, id);
    let written = false;
    try {
      return await this.work.run(authorization, true, async (access) => {
        await this.authorizeUpload(access, purpose);
        await mkdir(directory, { recursive: true });
        await writeFile(target, file.buffer, { flag: 'wx' });
        written = true;
        await access.tx.query(`INSERT INTO files (id, owner_id, object_key, original_name, mime, size_bytes, purpose, status, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', CASE ?
            WHEN 'PRACTICE_ATTACHMENT' THEN UTC_TIMESTAMP(3)+INTERVAL 1 DAY
            WHEN 'EMPLOYEE_IMPORT' THEN UTC_TIMESTAMP(3)+INTERVAL 7 DAY END)`,
        [id, access.actorId, id, originalName, fileMime, file.buffer.length, purpose, purpose]);
        return { id, originalName, mime: fileMime, sizeBytes: file.buffer.length, purpose, status: 'AVAILABLE' };
      });
    } catch (error) {
      if (written) {
        if (purpose !== 'EMPLOYEE_IMPORT') await unlink(target).catch(() => undefined);
        else {
          const registered = await this.database.initialize().then((db) => db.query('SELECT id FROM files WHERE id=?', [id])).catch(() => undefined);
          if (registered && !registered.length) await unlink(target).catch(() => undefined);
        }
      }
      throw error;
    }
  }

  // 重新验证文件访问权及文件状态，按用途返回字节或流。
  async download(authorization: string | undefined, id: string) {
    const file = await this.work.run(authorization, false, (access) => this.readable(access, id));
    try {
      const subdirectory = file.purpose === 'RESULT_EXPORT' ? 'result-exports' : file.purpose === 'ERROR_REPORT' ? 'employee-import' : undefined;
      const path = resolve(await eltdFileDirectory(this.database, subdirectory), file.objectKey);
      if (file.purpose === 'RESULT_EXPORT') {
        const handle = await open(path, 'r');
        try {
          if ((await handle.stat()).size !== Number(file.sizeBytes)) notFound();
          return { originalName: file.originalName, bytes: handle.createReadStream() };
        } catch (error) {
          await handle.close();
          throw error;
        }
      }
      const bytes = await readFile(path);
      if (bytes.length !== Number(file.sizeBytes)) notFound();
      return { originalName: file.originalName, bytes };
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') notFound();
      throw error;
    }
  }

  // 复用文件读取权限返回可用文件的元数据。
  async metadata(authorization: string | undefined, id: string) {
    return this.work.run(authorization, false, async (access) => {
      const { originalName, mime, sizeBytes, purpose, status } = await this.readable(access, id);
      return { id, originalName, mime, sizeBytes: Number(sizeBytes), purpose, status };
    });
  }

  // 结合文件用途、有效期、资源关联与账号部门范围判断可读性。
  private async readable(access: OrganizationAccess, id: string) {
    const [file]: DownloadRow[] = await access.tx.query(
      `SELECT object_key AS objectKey, original_name AS originalName, owner_id AS ownerId, size_bytes AS sizeBytes,
        mime, purpose, status FROM files WHERE id = ? AND purpose IN ('COURSE_RESOURCE','PRACTICE_ATTACHMENT','RESULT_EXPORT','ERROR_REPORT') AND status = 'AVAILABLE'
        AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP(3))`, [id],
    );
    if (!file || file.objectKey !== id) notFound();
    if (file.purpose === 'ERROR_REPORT') {
      await this.imports.authorizeReport(access, id);
      return file;
    }
    if (file.purpose === 'RESULT_EXPORT') {
      await this.exports.requireDownload(access, id);
      return file;
    }
    if (file.purpose === 'PRACTICE_ATTACHMENT') {
      const links: { deptId: string; learnerId: string | null; mentorId: string | null; reviewerId: string | null }[] = await access.tx.query(`
        SELECT DISTINCT e.dept_id AS deptId, IF(e.status='ACTIVE',e.user_id,NULL) AS learnerId,
          m.mentor_user_id AS mentorId,v.reviewer_id AS reviewerId
        FROM practice_submissions s JOIN learning_tasks t ON t.id=s.task_id JOIN learning_instances i ON i.id=t.instance_id
        JOIN plan_members m ON m.id=i.plan_member_id JOIN training_plans p ON p.id=m.plan_id JOIN employees e ON e.id=m.employee_id
        LEFT JOIN practice_reviews v ON v.submission_id=s.id
        WHERE s.attachment_id=? AND p.status IN ('ACTIVE','CLOSED')`, [id]);
      if (!links.length && file.ownerId === access.actorId && await this.isEmployee(access)) return file;
      if (links.some(({ learnerId }) => learnerId === access.actorId)) return file;
      const departments = links.filter(({ mentorId, reviewerId }) => mentorId === access.actorId || reviewerId === access.actorId);
      const review = departments.length ? await access.departmentScope('practice:review') : undefined;
      if (review !== undefined && departments.some(({ deptId }) => review === null || review.has(deptId))) return file;
      // 下载重新校验附件关联与员工当前部门，不能凭历史档案列表继续下载。
      const profile = links.length ? await profileReadScope(access) : undefined;
      if (profile !== undefined && links.some(({ deptId }) => profile === null || profile.has(deptId))) return file;
      if (departments.length && review === undefined) forbidden();
      notFound();
    }
    if (await this.hasResourceRead(access) && await this.courseManagerCanRead(access, file, id)) return file;
    const [learner] = await access.tx.query(`SELECT 1 FROM course_version_files f JOIN course_versions v ON v.id=f.course_version_id
      JOIN template_tasks k ON k.course_version_id=v.id AND k.type='READ' JOIN learning_tasks t ON t.template_task_id=k.id
      JOIN learning_instances i ON i.id=t.instance_id JOIN plan_members m ON m.id=i.plan_member_id
      JOIN training_plans p ON p.id=m.plan_id JOIN employees e ON e.id=m.employee_id
      WHERE f.file_id=? AND v.status IN ('PUBLISHED','UNPUBLISHED') AND v.content_blocked_at IS NULL
        AND e.user_id=? AND e.status='ACTIVE' AND p.status IN ('ACTIVE','CLOSED')
        AND UTC_TIMESTAMP(3)>=p.start_at AND t.status<>'LOCKED' LIMIT 1`, [id, access.actorId]);
    if (!learner) notFound();
    return file;
  }

  // 检查当前账号是否具备资源读取权限。
  private async hasResourceRead(access: OrganizationAccess) {
    try { await access.requirePermission('resource:read'); return true; }
    catch (error) {
      if (error instanceof HttpException && error.getStatus() === 403) return false;
      throw error;
    }
  }

  // 核对当前账号与目标员工的在用绑定。
  private async isEmployee(access: OrganizationAccess) {
    const [employee] = await access.tx.query("SELECT id FROM employees WHERE user_id=? AND status='ACTIVE'", [access.actorId]);
    return Boolean(employee);
  }

  // 检查课程维护相关权限能否读取指定课程版本附件。
  private async courseManagerCanRead(access: OrganizationAccess, file: DownloadRow, id: string) {
    const manager = await access.hasAll(COURSE_MANAGE_PERMISSION);
    const canReadDraft = manager || await access.hasAll(COURSE_PUBLISH_PERMISSION);
    const [reference]: { linked: number; visible: number | null }[] = await access.tx.query(
      `SELECT COUNT(*) AS linked,
        MAX(v.content_blocked_at IS NULL AND (v.status <> 'DRAFT' OR ?)) AS visible
        FROM course_version_files f JOIN course_versions v ON v.id = f.course_version_id WHERE f.file_id = ?`, [canReadDraft, id],
    );
    return Number(reference.linked) ? Boolean(Number(reference.visible)) : manager && access.actorId === file.ownerId;
  }

}
