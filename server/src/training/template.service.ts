// 负责可复用培养模板及版本生命周期。一次草稿保存同时校验修订、岗位、阶段任务和课程引用。
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EntityManager } from 'typeorm';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { conflict, ListFilter, notFound, OrganizationAccess, validate } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import { TemplateContentDto, TemplateCourseOptionsDto, TemplateCreateDto, TemplateDraftDto, TemplateListDto, TemplateStageDto, TemplateTaskDto } from './template.dto';

type Version = TemplateCreateDto & {
  id: string; templateId: string; revision: number; versionNo: number; status: 'DRAFT' | 'PUBLISHED';
};
type Template = { id: string; name: string; positionId: string | null; status: 'ACTIVE' | 'INACTIVE' };
const versions = `id, template_id AS templateId, version_no AS versionNo, status, revision,
  name_snapshot AS name, position_snapshot AS positionId, description`;
export const availableCourseVersion = "cv.status = 'PUBLISHED' AND cv.content_blocked_at IS NULL AND c.status = 'ACTIVE'";
const read = 'training:template:read';
const manage = 'training:template:manage';
const publish = 'training:template:publish';

@Injectable()
export class TemplateService {
  // 查询可复用模板及最新发布版本的适用性，标记不可作为新计划来源的课程引用。
  async list(access: OrganizationAccess, query: TemplateListDto) {
    await access.requirePermission(read);
    const filter = new ListFilter(query, ['name']);
    filter.add("visibility = 'REUSABLE'");
    if (!await this.canReadDraft(access)) {
      filter.add("EXISTS (SELECT 1 FROM template_versions v WHERE v.template_id=templates.id AND v.status='PUBLISHED')");
    }
    if (query.positionId) filter.add('position_id = ?', query.positionId);
    const page = await filter.page<Template>(access.tx, 'id, name, position_id AS positionId, status', 'templates', 'name', query);
    if (!page.items.length) return page;
    const ids = page.items.map(({ id }) => id);
    const rows: { templateId: string; resourceId: string | null }[] = await access.tx.query(`
      SELECT DISTINCT v.template_id AS templateId, IF(${availableCourseVersion}, NULL, cv.id) AS resourceId
      FROM template_versions v LEFT JOIN template_stages s ON s.template_version_id = v.id
      LEFT JOIN template_tasks t ON t.stage_id = s.id LEFT JOIN course_versions cv ON cv.id = t.course_version_id
      LEFT JOIN courses c ON c.id = cv.course_id
      WHERE v.template_id IN (?) AND v.status = 'PUBLISHED'
        AND v.version_no = (SELECT MAX(n.version_no) FROM template_versions n
                            WHERE n.template_id = v.template_id AND n.status = 'PUBLISHED')`, [ids]);
    const resources = new Map<string, string[]>();
    for (const { templateId, resourceId } of rows) {
      if (!resources.has(templateId)) resources.set(templateId, []);
      if (resourceId) resources.get(templateId)!.push(resourceId);
    }
    return { ...page, items: page.items.map((item) => ({
      ...item, usableForNewPlan: item.status === 'ACTIVE' && resources.get(item.id)?.length === 0,
      unavailableResourceVersionIds: resources.get(item.id) ?? [],
    })) };
  }

  // 校验模板维护权限和岗位后生成模板与首个草稿。
  async create(access: OrganizationAccess, dto: TemplateCreateDto) {
    await this.requireMutation(access, manage);
    await this.validatePosition(access.tx, dto.positionId);
    const templateId = randomUUID();
    await access.tx.query('INSERT INTO templates (id, name, position_id) VALUES (?, ?, ?)', [templateId, dto.name, dto.positionId]);
    return this.insertVersion(access.tx, templateId, 1, dto);
  }

  // 重建导入内容的阶段和任务 ID，生成可独立编辑的草稿。
  async importDraft(access: OrganizationAccess, dto: TemplateContentDto) {
    const created = await this.create(access, dto);
    this.validateStructure(dto.stages);
    await this.validateCourses(access.tx, dto.stages);
    // 副本独立于冲突版本。重新生成节点 ID，失败时连同新建模板一起回滚。
    await this.insertStructure(access.tx, created.versionId, this.freshStageIds(dto.stages));
    return created;
  }

  // 分页读取模板版本，对草稿应用额外读取权限。
  async history(access: OrganizationAccess, templateId: string, query: PageDto) {
    await access.requirePermission(read);
    await this.getTemplate(access.tx, templateId);
    const filter = new ListFilter({}, []);
    filter.add('template_id = ?', templateId);
    if (!await this.canReadDraft(access)) filter.add("status='PUBLISHED'");
    return filter.page<Version>(access.tx, versions, 'template_versions', 'version_no DESC', query);
  }

  // 读取完整编排结构，草稿按维护或发布权限开放。
  async version(access: OrganizationAccess, id: string) {
    await access.requirePermission(read);
    const version = await this.getVersion(access.tx, id);
    if (version.status !== 'PUBLISHED' && !await this.canReadDraft(access)) notFound();
    return { ...version, stages: await this.structure(access.tx, id) };
  }

  // 按模板和资源读取权限提供可引用的课程版本。
  async choices(access: OrganizationAccess, query: TemplateCourseOptionsDto) {
    await access.requirePermission(read);
    await access.requirePermission('resource:read');
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where = `WHERE ${availableCourseVersion}${query.keyword ? ' AND LOCATE(?, cv.title) > 0' : ''}`;
    const parameters = query.keyword ? [query.keyword] : [];
    const from = `FROM course_versions cv JOIN courses c ON c.id = cv.course_id ${where}`;
    const [[{ total }], items] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total ${from}`, parameters),
      access.tx.query(`SELECT cv.id, cv.title, cv.version_no AS versionNo ${from}
        ORDER BY cv.title, cv.version_no DESC, cv.id LIMIT ? OFFSET ?`, [...parameters, pageSize, (page - 1) * pageSize]),
    ]);
    return { items, total: Number(total), page, pageSize };
  }

  // 提供模板读取者使用的岗位选项，避免开放完整组织维护数据。
  async positions(access: OrganizationAccess, query: PageDto) {
    await access.requirePermission(read);
    return new ListFilter({}, []).page<{
      id: string; name: string; status: 'ACTIVE' | 'INACTIVE';
    }>(access.tx, 'id, name, status', 'positions', 'name', query);
  }

  // 在事务中锁定当前草稿，按修订校验后写入基本资料和阶段任务。
  async save(access: OrganizationAccess, id: string, dto: TemplateDraftDto) {
    await this.requireMutation(access, manage);
    const version = await this.getVersion(access.tx, id, true);
    this.requireDraft(version, dto.revision);
    await this.validatePosition(access.tx, dto.positionId);
    this.validateStructure(dto.stages);
    const previous = await this.structure(access.tx, id);
    await this.validateCourses(access.tx, dto.stages, previous);
    await access.tx.query('DELETE t FROM template_tasks t JOIN template_stages s ON s.id = t.stage_id WHERE s.template_version_id = ?', [id]);
    await access.tx.query('DELETE FROM template_stages WHERE template_version_id = ?', [id]);
    await this.insertStructure(access.tx, id, dto.stages);
    await access.tx.query(`UPDATE template_versions SET revision = revision + 1, name_snapshot = ?, position_snapshot = ?, description = ?
      WHERE id = ?`, [dto.name, dto.positionId, dto.description, id]);
    if (version.versionNo === 1) {
      await access.tx.query('UPDATE templates SET name = ?, position_id = ? WHERE id = ?', [dto.name, dto.positionId, version.templateId]);
    }
    return this.version(access, id);
  }

  // 发布前重新检查模板结构与所引用课程的有效性，后续计划使用冻结的模板版本。
  async publish(access: OrganizationAccess, id: string, revision: number, requestId: string) {
    await this.requireMutation(access, publish);
    const version = await this.getVersion(access.tx, id, true);
    this.requireDraft(version, revision);
    const stages = await this.structure(access.tx, id);
    validate(stages.length, '模板至少需要一个阶段');
    this.validateStructure(stages);
    await this.validateCourses(access.tx, stages);
    await this.validatePosition(access.tx, version.positionId);
    await access.tx.query(`UPDATE template_versions SET revision = revision + 1, status = 'PUBLISHED',
      published_at = UTC_TIMESTAMP(3) WHERE id = ?`, [id]);
    const [latest] = await access.tx.query(`SELECT id FROM template_versions WHERE template_id = ? AND status = 'PUBLISHED'
      ORDER BY version_no DESC LIMIT 1`, [version.templateId]);
    if (latest.id === id) {
      await access.tx.query('UPDATE templates SET name = ?, position_id = ? WHERE id = ?', [version.name, version.positionId, version.templateId]);
    }
    await recordAudit(access, requestId, 'TEMPLATE_VERSION_PUBLISH', 'TEMPLATE_VERSION', id,
      { templateId: version.templateId, versionNo: version.versionNo, revision: revision + 1 });
    return this.version(access, id);
  }

  // 从同一模板的指定来源复制内容，为新草稿分配独立的阶段和任务 ID。
  async copy(access: OrganizationAccess, templateId: string, sourceId: string) {
    await this.requireMutation(access, manage);
    await this.getTemplate(access.tx, templateId);
    const source = await this.getVersion(access.tx, sourceId);
    if (source.templateId !== templateId) notFound();
    if (source.status !== 'PUBLISHED') conflict('只能从已发布版本复制');
    const [{ versionNo }] = await access.tx.query('SELECT MAX(version_no) AS versionNo FROM template_versions WHERE template_id = ?', [templateId]);
    if (versionNo >= 4294967295) conflict('模板版本数量已达到上限');
    const created = await this.insertVersion(access.tx, templateId, versionNo + 1, source);
    const stages = this.freshStageIds(await this.structure(access.tx, sourceId));
    await this.insertStructure(access.tx, created.versionId, stages);
    return created;
  }

  // 为复制和导入的编排内容生成新的实体 ID。
  private freshStageIds(stages: TemplateStageDto[]) {
    return stages.map((stage) => ({
      ...stage, id: randomUUID(), tasks: stage.tasks.map((task) => ({ ...task, id: randomUUID() })),
    }));
  }

  // 组合模板读取、资源读取及对应的全组织写权限。
  private async requireMutation(access: OrganizationAccess, permission: string) {
    await access.requirePermission(read);
    await access.requirePermission('resource:read');
    await access.requireAll(permission);
  }

  // 判断当前账号能否查看尚未发布的模板版本。
  private async canReadDraft(access: OrganizationAccess) {
    return await access.hasAll(manage) || await access.hasAll(publish);
  }

  private async getTemplate(tx: EntityManager, id: string) {
    const [value] = await tx.query("SELECT id FROM templates WHERE id = ? AND visibility = 'REUSABLE'", [id]);
    if (!value) notFound();
  }

  private async getVersion(tx: EntityManager, id: string, lock = false): Promise<Version> {
    const [version] = await tx.query(`SELECT ${versions} FROM template_versions
      WHERE id = ? AND template_id IN (SELECT id FROM templates WHERE visibility = 'REUSABLE')${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!version) notFound();
    return version;
  }

  private async insertVersion(tx: EntityManager, templateId: string, versionNo: number, dto: TemplateCreateDto) {
    const versionId = randomUUID();
    await tx.query(`INSERT INTO template_versions (id, template_id, version_no, name_snapshot, position_snapshot, description)
      VALUES (?, ?, ?, ?, ?, ?)`, [versionId, templateId, versionNo, dto.name, dto.positionId, dto.description]);
    return { templateId, versionId, revision: 1 };
  }

  // 避免修改已发布版本以及用旧修订覆盖当前草稿。
  private requireDraft(version: Version, revision: number) {
    if (version.status !== 'DRAFT') conflict('已发布模板版本不可修改');
    if (version.revision !== revision) throw apiError(409, 'VERSION_CONFLICT', '草稿已更新，请重新加载', 40901);
    if (revision >= 4294967295) conflict('版本修订数已达到上限');
  }

  private async validatePosition(tx: EntityManager, id: string | null) {
    if (!id) return;
    const [position] = await tx.query("SELECT id FROM positions WHERE id = ? AND status = 'ACTIVE'", [id]);
    validate(position, '请选择有效岗位');
  }

  // 核对阶段和任务的唯一 ID、顺序与按类型填写的内容。
  private validateStructure(stages: TemplateStageDto[]) {
    const stageIds = new Set<string>();
    const taskIds = new Set<string>();
    for (const [index, stage] of stages.entries()) {
      validate(stage && stage.sortOrder === index + 1 && !stageIds.has(stage.id), '阶段 ID 和排序必须有效');
      stageIds.add(stage.id);
      for (const [taskIndex, task] of stage.tasks.entries()) {
        validate(task && task.sortOrder === taskIndex + 1 && !taskIds.has(task.id), '任务 ID 和排序必须有效');
        validate(task.type === 'READ'
          ? task.courseVersionId && task.instructions === undefined && task.acceptanceCriteria === undefined
          : task.courseVersionId === undefined && task.instructions && task.acceptanceCriteria,
        '阅读任务和实践任务须使用对应的配置字段');
        taskIds.add(task.id);
      }
    }
    validate(taskIds.size <= 100, '一个模板最多配置 100 项任务');
  }

  // 校验阅读任务引用的课程版本，区分沿用的历史引用与新选入的引用。
  private async validateCourses(tx: EntityManager, stages: TemplateStageDto[], previous: TemplateStageDto[] = []) {
    const retained = new Map(previous.flatMap(({ tasks }) => tasks.map(({ id, courseVersionId }) => [id, courseVersionId])));
    const newReferences = stages.flatMap(({ tasks }) => tasks.flatMap(({ id, courseVersionId }) =>
      courseVersionId && retained.get(id) !== courseVersionId ? [courseVersionId] : []));
    const ids = [...new Set(newReferences)].sort();
    if (!ids.length) return;
    const rows: { id: string; title: string; versionNo: number; available: number }[] = await tx.query(
      `SELECT cv.id, cv.title, cv.version_no AS versionNo, (${availableCourseVersion}) AS available
        FROM course_versions cv JOIN courses c ON c.id = cv.course_id WHERE cv.id IN (?) ORDER BY cv.id FOR UPDATE`, [ids],
    );
    validate(rows.length === ids.length, '部分课程版本不存在');
    const unavailable = rows.filter((row) => !Number(row.available));
    if (unavailable.length) conflict('课程版本不可用：' + unavailable.map((row) => `${row.title} v${row.versionNo}`).join('、'));
  }

  // 将阶段和任务表上的数据组装为有序的嵌套编排。
  private async structure(tx: EntityManager, id: string): Promise<TemplateStageDto[]> {
    const stages: Omit<TemplateStageDto, 'tasks'>[] = await tx.query(
      'SELECT id, sort_order AS sortOrder, title, suggested_days AS suggestedDays FROM template_stages WHERE template_version_id = ? ORDER BY sort_order', [id],
    );
    const rows: (TemplateTaskDto & { stageId: string })[] = await tx.query(`
      SELECT t.id, t.stage_id AS stageId, t.sort_order AS sortOrder, t.title, t.type, t.course_version_id AS courseVersionId,
        t.instructions, t.acceptance_criteria AS acceptanceCriteria
      FROM template_tasks t JOIN template_stages s ON s.id = t.stage_id WHERE s.template_version_id = ? ORDER BY t.sort_order`, [id]);
    const tasks = new Map<string, TemplateTaskDto[]>();
    for (const { stageId, id, sortOrder, title, type, courseVersionId, instructions, acceptanceCriteria } of rows) {
      if (!tasks.has(stageId)) tasks.set(stageId, []);
      tasks.get(stageId)!.push(type === 'READ' ? { id, sortOrder, title, type, courseVersionId }
        : { id, sortOrder, title, type, instructions, acceptanceCriteria });
    }
    return stages.map((stage) => ({ ...stage, tasks: tasks.get(stage.id) ?? [] }));
  }

  // 将已校验的阶段和任务写入对应版本。
  private async insertStructure(tx: EntityManager, id: string, stages: TemplateStageDto[]) {
    if (!stages.length) return;
    try {
      await tx.query('INSERT INTO template_stages (id, template_version_id, sort_order, title, suggested_days) VALUES ?',
        [stages.map((stage) => [stage.id, id, stage.sortOrder, stage.title, stage.suggestedDays])]);
      await tx.query(`INSERT INTO template_tasks (id, stage_id, sort_order, type, title, course_version_id, instructions, acceptance_criteria)
        VALUES ?`, [stages.flatMap((stage) => stage.tasks.map((task) => [
        task.id, stage.id, task.sortOrder, task.type, task.title, task.courseVersionId ?? null,
        task.instructions ?? null, task.acceptanceCriteria ?? null,
      ]))]);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ER_DUP_ENTRY') conflict('阶段或任务 ID 已被其他模板版本使用');
      throw error;
    }
  }
}
