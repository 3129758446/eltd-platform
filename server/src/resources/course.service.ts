// 负责课程目录和版本状态。草稿更新受修订控制，发布和下架与审计同事务写入。
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { ListFilter, OrganizationAccess, conflict, forbidden, notFound, validate } from '../organization/organization-access';
import { PageDto, Status } from '../organization/organization.dto';
import { COURSE_MANAGE_PERMISSION, COURSE_PUBLISH_PERMISSION, courseVersionFileIds, replaceCourseFiles, validateCourseFiles } from './course-files';
import {
  CourseListDto, CreateCourseDto, CreateCourseVersionDto, SaveCourseDraftDto, UnpublishCourseVersionDto, UpdateCourseDto,
} from './course.dto';

type Course = { id: string; title: string; categoryId: string; status: Status };
type VersionSummary = {
  id: string; courseId: string; versionNo: number; revision: number; title: string;
  status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED'; publishedAt: Date | null; unpublishedAt: Date | null;
};
type Version = VersionSummary & {
  summary: string; content: string; estimatedMinutes: number; contentBlockedAt: Date | null; fileIds: string[];
};

const managePermission = COURSE_MANAGE_PERMISSION;
const publicationPermission = COURSE_PUBLISH_PERMISSION;
const courseFields = 'id, title, category_id AS categoryId, status';
const versionFields = `id, course_id AS courseId, version_no AS versionNo, revision, title, status,
  published_at AS publishedAt, unpublished_at AS unpublishedAt`;
const versionDetail = versionFields + ', summary, content, estimated_minutes AS estimatedMinutes, content_blocked_at AS contentBlockedAt';

@Injectable()
export class EltdCourseService {
  // 按资源读取权限、课程标题、状态和分类查询目录。
  async list(access: OrganizationAccess, query: CourseListDto) {
    await access.requirePermission('resource:read');
    const filter = new ListFilter(query, ['title']);
    if (query.categoryId) filter.add('category_id = ?', query.categoryId);
    return filter.page<Course>(access.tx, courseFields, 'courses', 'title', query);
  }

  // 校验资源读取权限后加载课程基础记录。
  async get(access: OrganizationAccess, id: string) {
    await access.requirePermission('resource:read');
    return this.findCourse(access, id);
  }

  // 要求课程维护权限并确认分类在用，创建课程基础记录。
  async create(access: OrganizationAccess, dto: CreateCourseDto): Promise<Course> {
    await access.requireAll(managePermission);
    await this.requireActiveCategory(access, dto.categoryId);
    const id = randomUUID();
    await access.tx.query('INSERT INTO courses (id, category_id, title, created_by) VALUES (?, ?, ?, ?)',
      [id, dto.categoryId, dto.title, access.actorId]);
    return { id, title: dto.title, categoryId: dto.categoryId, status: 'ACTIVE' };
  }

  // 按维护权限更新课程资料，校验归类变化和状态。
  async update(access: OrganizationAccess, id: string, dto: UpdateCourseDto): Promise<Course> {
    await access.requireAll(managePermission);
    validate(dto.title !== undefined || dto.categoryId !== undefined || dto.status !== undefined, '至少提供一个修改字段');
    const current = await this.findCourse(access, id, true);
    const next = { ...current, title: dto.title ?? current.title, categoryId: dto.categoryId ?? current.categoryId,
      status: dto.status ?? current.status };
    if (next.categoryId !== current.categoryId || (current.status === 'INACTIVE' && next.status === 'ACTIVE')) {
      await this.requireActiveCategory(access, next.categoryId);
    }
    await access.tx.query('UPDATE courses SET title = ?, category_id = ?, status = ? WHERE id = ?',
      [next.title, next.categoryId, next.status, id]);
    return next;
  }

  // 列出指定课程的版本，对草稿使用额外权限过滤。
  async versions(access: OrganizationAccess, courseId: string, query: PageDto) {
    await access.requirePermission('resource:read');
    await this.findCourse(access, courseId);
    const filter = new ListFilter(query, []);
    filter.add('course_id = ?', courseId);
    if (!await access.hasAll(managePermission)) {
      filter.add(await access.hasAll(publicationPermission) ? 'content_blocked_at IS NULL' : "status <> 'DRAFT' AND content_blocked_at IS NULL");
    }
    return filter.page<VersionSummary>(access.tx, versionFields, 'course_versions', 'version_no DESC', query);
  }

  // 读取版本正文和附件标识，区分草稿与历史版本的访问规则。
  async version(access: OrganizationAccess, id: string) {
    await access.requirePermission('resource:read');
    const version = await this.findVersion(access, id);
    if ((version.status === 'DRAFT' || version.contentBlockedAt) && !await access.hasAll(managePermission) &&
      (version.contentBlockedAt || !await access.hasAll(publicationPermission))) forbidden();
    return version;
  }

  // 锁定所属课程分配新版本号，按需复制本课程内原版本和附件。
  async createVersion(access: OrganizationAccess, courseId: string, dto: CreateCourseVersionDto) {
    await this.requireDraftAccess(access);
    const course = await this.findCourse(access, courseId, true);
    if (course.status !== 'ACTIVE') conflict('停用课程不能新增草稿');
    await this.requireActiveCategory(access, course.categoryId);
    let source: Version | undefined;
    if (dto.sourceVersionId) {
      source = await this.findVersion(access, dto.sourceVersionId, { courseId });
      if (source.contentBlockedAt) conflict('已阻断的版本不能复制');
      await validateCourseFiles(access, source.fileIds, source.fileIds);
    }
    const [{ latest }]: { latest: number }[] = await access.tx.query(
      'SELECT COALESCE(MAX(version_no), 0) AS latest FROM course_versions WHERE course_id = ?', [courseId],
    );
    if (Number(latest) >= 4294967295) conflict('课程版本数已达到上限');
    const id = randomUUID();
    await access.tx.query(`INSERT INTO course_versions (id, course_id, version_no, title, summary, content, estimated_minutes)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, courseId, Number(latest) + 1, source?.title ?? course.title, source?.summary ?? '', source?.content ?? '', source?.estimatedMinutes ?? 0]);
    if (source?.fileIds.length) await replaceCourseFiles(access, id, source.fileIds);
    return this.findVersion(access, id);
  }

  // 核对修订、草稿状态和附件有效性，再更新正文和附件关联。
  async saveDraft(access: OrganizationAccess, id: string, dto: SaveCourseDraftDto) {
    await this.requireDraftAccess(access);
    const current = await this.findVersion(access, id);
    if (current.status !== 'DRAFT') conflict('只能修改草稿版本');
    this.requireRevision(current, dto.revision);
    await validateCourseFiles(access, dto.fileIds, current.fileIds);
    const result: { affectedRows: number } = await access.tx.query(
      `UPDATE course_versions SET revision = revision + 1, title = ?, summary = ?, content = ?, estimated_minutes = ?
       WHERE id = ? AND status = 'DRAFT' AND revision = ?`,
      [dto.title, dto.summary, dto.content, dto.estimatedMinutes, id, dto.revision],
    );
    if (result.affectedRows !== 1) this.versionConflict();
    await replaceCourseFiles(access, id, dto.fileIds);
    return this.findVersion(access, id);
  }

  // 版本发布前锁定当前草稿并核对 revision，避免保存与发布并发时发布了过期内容。
  async publish(access: OrganizationAccess, id: string, revision: number, requestId: string) {
    await access.requirePermission('resource:read');
    await access.requireAll(publicationPermission);
    const current = await this.findVersion(access, id, { lock: true });
    this.requireRevision(current, revision);
    if (current.status !== 'DRAFT') conflict('只能发布草稿版本');
    const course = await this.findCourse(access, current.courseId, true);
    if (course.status !== 'ACTIVE') conflict('停用课程不能发布版本');
    await this.requireActiveCategory(access, course.categoryId);
    validate(current.content.trim().length > 0, '发布前须填写课程正文');
    await validateCourseFiles(access, current.fileIds, current.fileIds);
    return this.applyPublication(access, current, 'PUBLISHED', requestId, null);
  }

  // 校验发布权限和修订后记录下架原因，保留历史版本的数据。
  async unpublish(access: OrganizationAccess, id: string, dto: UnpublishCourseVersionDto, requestId: string) {
    await access.requirePermission('resource:read');
    await access.requireAll(publicationPermission);
    const current = await this.findVersion(access, id, { lock: true });
    this.requireRevision(current, dto.revision);
    if (current.status !== 'PUBLISHED') conflict('只能下架已发布的版本');
    return this.applyPublication(access, current, 'UNPUBLISHED', requestId, dto.reason);
  }

  // 提交版本状态、修订和审计记录，并返回更新后的版本。
  private async applyPublication(
    access: OrganizationAccess, current: Version, status: 'PUBLISHED' | 'UNPUBLISHED', requestId: string, reason: string | null,
  ) {
    const publish = status === 'PUBLISHED';
    const timestamp = publish ? 'published_at = UTC_TIMESTAMP(3)' : 'unpublished_at = GREATEST(published_at, UTC_TIMESTAMP(3))';
    const result: { affectedRows: number } = await access.tx.query(
      `UPDATE course_versions SET status = ?, revision = revision + 1, ${timestamp}
        WHERE id = ? AND status = ? AND revision = ?`,
      [status, current.id, current.status, current.revision],
    );
    if (result.affectedRows !== 1) this.versionConflict();
    await recordAudit(access, requestId, publish ? 'PUBLISH' : 'UNPUBLISH', 'COURSE_VERSION', current.id,
      { courseId: current.courseId, fromStatus: current.status, toStatus: status, revision: current.revision + 1, reason });
    return this.findVersion(access, current.id);
  }

  // 校验并发修订并保护修订号上限。
  private requireRevision(current: Version, revision: number) {
    if (current.revision !== revision) this.versionConflict();
    if (current.revision >= 4294967295) conflict('版本修订数已达到上限');
  }

  private versionConflict(): never {
    throw apiError(409, 'VERSION_CONFLICT', '课程版本已被更新，请先重新加载', 40901);
  }

  private async findCourse(access: OrganizationAccess, id: string, lock = false) {
    const [course]: Course[] = await access.tx.query(
      `SELECT ${courseFields} FROM courses WHERE id = ?` + (lock ? ' FOR UPDATE' : ''), [id],
    );
    if (!course) notFound();
    return course;
  }

  // 写草稿要求同时具备资源读取和全组织课程维护权限。
  private async requireDraftAccess(access: OrganizationAccess) {
    await access.requirePermission('resource:read');
    await access.requireAll(managePermission);
  }

  // 按版本及可选课程归属读取详情，并加载附件 ID。
  private async findVersion(access: OrganizationAccess, id: string, { courseId, lock }: { courseId?: string; lock?: boolean } = {}) {
    const [version]: Omit<Version, 'fileIds'>[] = await access.tx.query(
      `SELECT ${versionDetail} FROM course_versions WHERE id = ?` + (courseId ? ' AND course_id = ?' : '') + (lock ? ' FOR UPDATE' : ''),
      courseId ? [id, courseId] : [id],
    );
    if (!version) notFound();
    return { ...version, fileIds: await courseVersionFileIds(access, version.id) };
  }

  // 确认目标分类存在且在用，写流程锁定分类状态。
  private async requireActiveCategory(access: OrganizationAccess, id: string) {
    const [category]: { status: Status }[] = await access.tx.query('SELECT status FROM course_categories WHERE id = ? FOR UPDATE', [id]);
    if (!category) notFound();
    if (category.status !== 'ACTIVE') conflict('请选择在用的课程分类');
  }
}
