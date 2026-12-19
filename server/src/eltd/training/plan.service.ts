import { HttpException, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { conflict, Department, departmentSql, descendants, forbidden, ListFilter, notFound, OrganizationAccess, validate } from '../organization/organization-access';
import { ExplicitSelectionDto, PlanApprovalListDto, PlanAssigneeOptionsDto, PlanCreateDto, PlanDraftDto, PlanEmployeeOptionsDto, PlanListDto,
  PlanMembersDto, PlanMode, PlanSubmitDto, planStatuses, SelectionPreviewDto } from './plan.dto';
import { availableCourseVersion } from './template.service';

const manage = 'training:plan:create';
const approve = 'training:plan:approve';
const mentorPermission = 'practice:review';
const publishPermission = 'training:plan:publish';
const directPublishPermission = 'training:plan:direct-publish';
const planFields = `id,name,mode,status,revision,owner_id AS ownerId,created_by AS createdBy,start_at AS startAt,
  due_at AS dueAt,review_until AS reviewUntil,template_version_id AS templateVersionId,approver_id AS approverId,
  mentor_id AS mentorId,activated_at AS activatedAt,closed_at AS closedAt,draft_config AS config,
  submitted_revision AS submittedRevision`;
type DraftConfig = { selection: ExplicitSelectionDto | null; courseVersionIds?: string[]; reviewGraceDays?: number | null };
type Plan = {
  id: string; name: string; mode: PlanMode; status: typeof planStatuses[number]; revision: number; ownerId: string; createdBy: string;
  startAt: Date | null; dueAt: Date | null; reviewUntil: Date | null; templateVersionId: string | null;
  approverId: string | null; mentorId: string | null; activatedAt: Date | null; closedAt: Date | null; config: DraftConfig;
  submittedRevision: number | null;
};
type Employee = { id: string; displayName: string; deptId: string; employeeNo: string; positionId: string; userId: string };
const rosterFields = 'e.id, e.display_name AS displayName, e.dept_id AS deptId, e.employee_no AS employeeNo, e.position_id AS positionId, e.user_id AS userId';
const roster = "employees e JOIN users u ON u.id = e.user_id AND u.status = 'ACTIVE'";
type Scope = Set<string> | null;
type CandidateScope = { id: string; displayName: string; scopeType: 'ALL' | 'DEPARTMENT' | 'DEPARTMENT_TREE'; departmentId: string | null };
type ApprovalAction = 'SUBMIT' | 'APPROVE' | 'REJECT' | 'WITHDRAW';
type FrozenMember = Employee & { deptName: string };
type MemberSnapshot = { id: string; employeeId: string; employeeName: string; deptSnapshotId: string; deptSnapshotName: string; mentorUserId: string | null };
type JobRecord = {
  id: string; type: 'PLAN_PUBLISH'; status: string; attempt: number; planId: string; requesterId: string;
  expectedCount: number; successCount: number; failedCount: number; failureReason: string | null;
  resultFileId: string | null; errorFileId: string | null; startedAt: Date | null; finishedAt: Date | null; createdAt: Date;
};
const jobFields = `id,type,status,attempt,plan_id AS planId,requester_id AS requesterId,expected_count AS expectedCount,
  success_count AS successCount,failed_count AS failedCount,last_error_code AS failureReason,result_file_id AS resultFileId,
  error_file_id AS errorFileId,started_at AS startedAt,finished_at AS finishedAt,created_at AS createdAt`;

@Injectable()
export class PlanService {
  async list(access: OrganizationAccess, query: PlanListDto) {
    const scope = await access.departments(manage);
    const filter = new ListFilter({}, []);
    filter.add('owner_id = ?', access.actorId);
    if (query.mode) filter.add('mode = ?', query.mode);
    if (query.status) filter.add('status = ?', query.status);
    if (query.ownerId) filter.add('owner_id = ?', query.ownerId);
    if (query.keyword) filter.add('LOCATE(?, name) > 0', query.keyword);
    if (scope) {
      if (!scope.size) return { items: [], total: 0, page: query.page ?? 1, pageSize: query.pageSize ?? 20 };
      filter.add(`NOT EXISTS (SELECT 1 FROM JSON_TABLE(training_plans.draft_config, '$.selection.ids[*]'
        COLUMNS (employee_id CHAR(36) PATH '$')) AS selected
        LEFT JOIN employees e ON e.id = CONVERT(selected.employee_id USING ascii) COLLATE ascii_bin
        WHERE e.id IS NULL OR e.dept_id NOT IN (${[...scope].map(() => '?').join(',')}))`, ...scope);
    }
    const page = await filter.page<Plan>(access.tx, planFields, 'training_plans', 'name', { page: query.page, pageSize: query.pageSize });
    return { ...page, items: page.items.map((plan) => this.summary(plan, this.ownerCommands(plan))) };
  }

  async create(access: OrganizationAccess, dto: PlanCreateDto) {
    await access.scopes(manage);
    const id = randomUUID();
    const config = dto.mode === 'QUICK' ? { selection: null, courseVersionIds: [] } : { selection: null, reviewGraceDays: null };
    await access.tx.query('INSERT INTO training_plans (id,name,mode,draft_config,created_by,owner_id) VALUES (?,?,?,?,?,?)',
      [id, dto.name, dto.mode, JSON.stringify(config), access.actorId, access.actorId]);
    return this.detail(access, await this.ownedPlan(access, id, null), true, false);
  }

  async get(access: OrganizationAccess, id: string) {
    const plan = await this.loadPlan(access, id);
    if (plan.ownerId === access.actorId) {
      await this.requirePlanScope(access, plan, await access.departments(manage));
      return this.detail(access, plan, true, false);
    }
    await this.requireApprovalRead(access, plan);
    return this.detail(access, plan, false, true);
  }

  async save(access: OrganizationAccess, id: string, dto: PlanDraftDto) {
    const scope = await access.departments(manage);
    const plan = await this.ownedPlan(access, id, scope);
    this.checkRevision(plan, dto.revision);
    validate(dto.revision < 4294967295, '计划修订数已达到上限');
    const startAt = this.date(dto.startAt);
    const dueAt = this.date(dto.dueAt);
    validate(!startAt || !dueAt || startAt < dueAt, '开始时间必须早于培训截止时间');
    const selection = dto.selection ? { mode: dto.selection.mode, ids: [...dto.selection.ids].sort() } : null;
    if (selection) await this.requireSelectionScope(access, selection.ids, scope);
    const config: DraftConfig = { selection };
    const { courseVersionIds, templateVersionId, approverId, mentorId, reviewGraceDays } = dto;
    if (plan.mode === 'QUICK') {
      validate(courseVersionIds && [templateVersionId, approverId, mentorId, reviewGraceDays].every((value) => value === undefined),
        '快速培训草稿须填写课程版本列表');
      config.courseVersionIds = courseVersionIds;
      if (courseVersionIds.length) {
        const [row] = await access.tx.query('SELECT COUNT(*) AS total FROM course_versions WHERE id IN (?) AND status <> ?', [courseVersionIds, 'DRAFT']);
        validate(Number(row.total) === courseVersionIds.length, '部分课程版本不存在或尚未发布');
      }
    } else {
      validate(courseVersionIds === undefined && templateVersionId !== undefined && approverId !== undefined
        && mentorId !== undefined && reviewGraceDays !== undefined, '阶段培养草稿须填写模板、审批人、导师和审核宽限期');
      config.reviewGraceDays = reviewGraceDays;
      if (templateVersionId) {
        const [version] = await access.tx.query(`SELECT v.id FROM template_versions v JOIN templates t ON t.id = v.template_id
          WHERE v.id = ? AND v.status = 'PUBLISHED' AND t.visibility = 'REUSABLE'`, [templateVersionId]);
        validate(version, '模板版本不存在或尚未发布');
      }
      if (plan.approverId !== approverId) await this.requireCandidate(access, approverId, scope, approve);
      if (plan.mentorId !== mentorId) await this.requireCandidate(access, mentorId, scope, mentorPermission);
    }
    await access.tx.query(`UPDATE training_plans SET name = ?, start_at = ?, due_at = ?, draft_config = ?, template_version_id = ?,
      approver_id = ?, mentor_id = ?, revision = revision + 1 WHERE id = ?`,
    [dto.name, startAt, dueAt, JSON.stringify(config), templateVersionId ?? null, approverId ?? null, mentorId ?? null, id]);
    return this.detail(access, await this.ownedPlan(access, id, scope), true, false);
  }

  async preview(access: OrganizationAccess, dto: SelectionPreviewDto) {
    const scope = await access.departments(manage);
    const plan = await this.ownedPlan(access, dto.planId, scope);
    this.checkRevision(plan, dto.revision);
    const ids = [...dto.selection.ids].sort();
    if (JSON.stringify(ids) !== JSON.stringify(plan.config.selection?.ids)) {
      throw apiError(409, 'SELECTION_CHANGED', '请保存当前名单后重新预览', 40903);
    }
    const members = await this.currentMembers(access, ids);
    const [clock] = await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 10 MINUTE) AS expiresAt');
    const previewId = randomUUID();
    await access.tx.query(`INSERT INTO employee_selection_previews
      (id,actor_id,plan_id,plan_revision,selection_hash,member_hash,member_count,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    [previewId, access.actorId, plan.id, plan.revision, this.digest({ mode: 'EXPLICIT', ids }), this.digest(members), members.length, clock.expiresAt, clock.now]);
    return { previewId, count: members.length, expiresAt: clock.expiresAt,
      sample: members.slice(0, 20).map(({ id, displayName, deptId }) => ({ id, displayName, deptId })) };
  }

  async employees(access: OrganizationAccess, query: PlanEmployeeOptionsDto) {
    const scope = await access.departments(manage);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    if (scope?.size === 0) return { items: [], total: 0, page, pageSize };
    const where = `WHERE e.status = 'ACTIVE'${scope ? ' AND e.dept_id IN (?)' : ''}
      ${query.keyword ? ' AND (LOCATE(?, e.display_name) > 0 OR LOCATE(?, e.employee_no) > 0)' : ''}`;
    const values = [...(scope ? [[...scope]] : []), ...(query.keyword ? [query.keyword, query.keyword] : [])];
    const [[{ total }], items] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total FROM ${roster} ${where}`, values),
      access.tx.query(`SELECT ${rosterFields} FROM ${roster} ${where} ORDER BY e.employee_no,e.id LIMIT ? OFFSET ?`,
        [...values, pageSize, (page - 1) * pageSize]),
    ]);
    return { items, total: Number(total), page, pageSize };
  }

  async definitions(access: OrganizationAccess, id: string, query: PlanEmployeeOptionsDto) {
    const plan = await this.ownedPlan(access, id, await access.departments(manage));
    const filter = new ListFilter(query, [plan.mode === 'QUICK' ? 'cv.title' : 'v.name_snapshot']);
    if (plan.mode === 'QUICK') {
      filter.add(availableCourseVersion);
      return filter.page<{ id: string; title: string; versionNo: number }>(access.tx,
        'cv.id AS id, cv.title, cv.version_no AS versionNo', 'course_versions cv JOIN courses c ON c.id = cv.course_id',
        'cv.title, cv.version_no DESC, cv.id', query);
    }
    filter.add(`v.status = 'PUBLISHED' AND t.visibility = 'REUSABLE' AND t.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM template_stages s JOIN template_tasks k ON k.stage_id = s.id
        JOIN course_versions cv ON cv.id = k.course_version_id JOIN courses c ON c.id = cv.course_id
        WHERE s.template_version_id = v.id AND NOT (${availableCourseVersion}))`);
    return filter.page<{ id: string; title: string; versionNo: number }>(access.tx,
      'v.id AS id, v.name_snapshot AS title, v.version_no AS versionNo', 'template_versions v JOIN templates t ON t.id = v.template_id',
      'v.name_snapshot, v.version_no DESC, v.id', query);
  }

  async assignees(access: OrganizationAccess, id: string, { kind, keyword, page = 1, pageSize = 20 }: PlanAssigneeOptionsDto) {
    const scope = await access.departments(manage);
    const plan = await this.ownedPlan(access, id, scope);
    validate(plan.mode === 'PHASED', '只有阶段培养计划可配置审批人和导师');
    const rows: CandidateScope[] = await access.tx.query(`
      SELECT u.id,u.display_name AS displayName,s.scope_type AS scopeType,s.department_id AS departmentId
      FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id AND r.status = 'ACTIVE'
      JOIN role_permissions rp ON rp.role_id = r.id JOIN permissions p ON p.id = rp.permission_id
      JOIN role_scopes s ON s.user_role_id = ur.id
      WHERE u.status = 'ACTIVE' AND p.code = ? ${kind === 'APPROVER' ? 'AND u.id <> ?' : ''}
        ${keyword ? 'AND (LOCATE(?,u.display_name) > 0 OR LOCATE(?,u.username) > 0)' : ''}
      ORDER BY u.display_name,u.id`, [kind === 'APPROVER' ? approve : mentorPermission,
      ...(kind === 'APPROVER' ? [access.actorId] : []), ...(keyword ? [keyword, keyword] : [])]);
    let targets: string[] | undefined;
    if (plan.config.selection) {
      const departments: { deptId: string }[] = await access.tx.query('SELECT DISTINCT dept_id AS deptId FROM employees WHERE id IN (?)',
        [plan.config.selection.ids]);
      targets = departments.map(({ deptId }) => deptId);
    }
    const tree: Department[] = rows.some(({ scopeType }) => scopeType === 'DEPARTMENT_TREE') ? await access.tx.query(departmentSql) : [];
    const subtrees = new Map<string, Set<string>>();
    const candidates = new Map<string, { id: string; displayName: string; coverage: Scope }>();
    for (const row of rows) {
      const candidate = candidates.get(row.id) ?? { id: row.id, displayName: row.displayName, coverage: new Set<string>() };
      candidates.set(row.id, candidate);
      if (row.scopeType === 'ALL') candidate.coverage = null;
      else if (candidate.coverage && row.departmentId) {
        if (row.scopeType === 'DEPARTMENT') candidate.coverage.add(row.departmentId);
        else {
          const subtree = subtrees.get(row.departmentId) ?? descendants(tree, row.departmentId);
          subtrees.set(row.departmentId, subtree);
          for (const deptId of subtree) candidate.coverage.add(deptId);
        }
      }
    }
    const matches = [...candidates.values()].filter(({ coverage }) => {
      if (!coverage) return true;
      if (targets?.length) return targets.every((deptId) => coverage.has(deptId));
      return scope ? [...scope].some((deptId) => coverage.has(deptId)) : coverage.size > 0;
    });
    const offset = (page - 1) * pageSize;
    return { items: matches.slice(offset, offset + pageSize).map(({ id: userId, displayName }) => ({ id: userId, displayName })),
      total: matches.length, page, pageSize };
  }

  async submit(access: OrganizationAccess, id: string, dto: PlanSubmitDto) {
    const plan = await this.ownedPlan(access, id, await access.departments(manage));
    this.checkRevision(plan, dto.revision);
    validate(plan.mode === 'PHASED', '仅阶段培养可提交审批');
    validate(plan.startAt && plan.dueAt && plan.approverId && plan.templateVersionId && plan.config.selection, '请完成计划时间、名单、模板和审批人配置');
    if (plan.approverId === access.actorId) forbidden();
    const members = await this.verifyPreview(access, plan, dto.previewId, plan.config.selection);
    const [definition] = await access.tx.query(`SELECT v.id, t.status FROM template_versions v JOIN templates t ON t.id = v.template_id
      WHERE v.id = ? AND v.status = 'PUBLISHED' AND t.visibility = 'REUSABLE' FOR UPDATE`, [plan.templateVersionId]);
    if (!definition || definition.status !== 'ACTIVE') throw apiError(409, 'RESOURCE_UNAVAILABLE', '请选择可用于新计划的模板版本');
    const tasks: { type: 'READ' | 'PRACTICE'; resourceAvailable: number | null }[] = await access.tx.query(`
      SELECT k.type, (${availableCourseVersion}) AS resourceAvailable FROM template_stages s JOIN template_tasks k ON k.stage_id = s.id
      LEFT JOIN course_versions cv ON cv.id = k.course_version_id LEFT JOIN courses c ON c.id = cv.course_id
      WHERE s.template_version_id = ? ORDER BY cv.id,k.id FOR UPDATE`, [plan.templateVersionId]);
    if (!tasks.length || tasks.some((task) => task.type === 'READ' && !Number(task.resourceAvailable))) {
      throw apiError(409, 'RESOURCE_UNAVAILABLE', '模板中存在不可引用的课程版本，请更换模板');
    }
    const practice = tasks.some((task) => task.type === 'PRACTICE');
    await this.requireAssignee(access, plan.approverId, approve, members);
    if (practice) {
      validate(plan.mentorId, '包含实践任务的计划必须指定有效导师');
      validate(!members.some(({ userId }) => userId === plan.mentorId), '导师不能审核自己的实践任务');
      await this.requireAssignee(access, plan.mentorId, mentorPermission, members);
    }
    const reviewUntil = new Date(plan.dueAt.getTime() + (practice ? plan.config.reviewGraceDays ?? 3 : 0) * 86_400_000);
    validate(Number.isFinite(reviewUntil.getTime()) && reviewUntil.getUTCFullYear() <= 9999, '审核截止时间超出支持范围');
    const revision = this.nextRevision(plan);
    this.requireBeforeDue(plan, await this.now(access));
    await access.tx.query('DELETE FROM plan_members WHERE plan_id = ?', [id]);
    await access.tx.query(`INSERT INTO plan_members
      (id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot,mentor_user_id) VALUES ?`,
    [members.map((member) => [randomUUID(), id, member.id, member.deptId, member.deptName, member.positionId, practice ? plan.mentorId : null])]);
    const changed = await access.tx.query(`UPDATE training_plans SET status = 'PENDING', revision = ?, submitted_revision = ?, review_until = ?
      WHERE id = ? AND status = 'DRAFT' AND revision = ? AND UTC_TIMESTAMP(3) < due_at`,
    [revision, revision, reviewUntil, id, plan.revision]);
    if (!changed.affectedRows) this.requireBeforeDue(plan, await this.now(access));
    if (!changed.affectedRows) conflict('计划状态已变更');
    await this.recordApproval(access, plan, revision, 'SUBMIT', null);
    return this.detail(access, await this.loadPlan(access, id), true, false);
  }

  async decide(access: OrganizationAccess, id: string, revision: number, action: 'APPROVE' | 'REJECT' | 'WITHDRAW',
    reason: string | null, requestId?: string) {
    const plan = await this.loadPlan(access, id);
    const withdraw = action === 'WITHDRAW';
    const scope = await access.departments(withdraw ? manage : approve);
    if (withdraw ? plan.ownerId !== access.actorId :
      plan.approverId !== access.actorId || plan.ownerId === access.actorId) forbidden();
    if (plan.mode !== 'PHASED' || (plan.status !== 'PENDING' && !(withdraw && plan.status === 'APPROVED'))) {
      conflict('当前计划状态无法执行该审批操作');
    }
    const members = await this.requireFrozenScope(access, plan.id, scope);
    validate(members, '冻结成员名单缺失');
    this.checkRevision(plan, revision);
    if (!withdraw) {
      const [submission] = await access.tx.query("SELECT actor_id AS actorId FROM plan_approvals WHERE plan_id = ? AND submission_revision = ? AND action = 'SUBMIT'",
        [id, plan.submittedRevision]);
      if (!submission || submission.actorId === access.actorId) forbidden();
      this.requireBeforeDue(plan, await this.now(access));
    }
    const approved = action === 'APPROVE';
    const changed = await access.tx.query(`UPDATE training_plans SET status = ?, revision = ?,
      submitted_revision = ?, review_until = ? WHERE id = ? AND status = ? AND revision = ?
      ${withdraw ? '' : 'AND UTC_TIMESTAMP(3) < due_at'}`,
    [approved ? 'APPROVED' : 'DRAFT', this.nextRevision(plan), approved ? plan.submittedRevision : null,
      approved ? plan.reviewUntil : null, id, plan.status, revision]);
    if (!changed.affectedRows && !withdraw) this.requireBeforeDue(plan, await this.now(access));
    if (!changed.affectedRows) conflict('计划状态已变更');
    await this.recordApproval(access, plan, plan.submittedRevision!, action, reason, requestId);
    return this.detail(access, await this.loadPlan(access, id), withdraw, !withdraw);
  }

  async approvals(access: OrganizationAccess, query: PlanApprovalListDto) {
    const scope = await access.departments(approve);
    const filter = new ListFilter({}, []);
    if (query.group === 'HISTORY') {
      filter.add(`EXISTS (SELECT 1 FROM plan_approvals a WHERE a.plan_id = training_plans.id
        AND a.actor_id = ? AND a.action IN ('APPROVE','REJECT'))`, access.actorId);
      filter.add("(status = 'DRAFT' OR approver_id = ?)", access.actorId);
    } else {
      filter.add("status = 'PENDING' AND approver_id = ? AND owner_id <> ? AND UTC_TIMESTAMP(3) < due_at", access.actorId, access.actorId);
    }
    if (query.planId) filter.add('id = ?', query.planId);
    filter.add('EXISTS (SELECT 1 FROM plan_members m WHERE m.plan_id = training_plans.id)');
    if (scope) {
      if (!scope.size) return { items: [], total: 0, page: query.page ?? 1, pageSize: query.pageSize ?? 20 };
      filter.add(`NOT EXISTS (SELECT 1 FROM plan_members m JOIN employees e ON e.id = m.employee_id
        WHERE m.plan_id = training_plans.id AND e.dept_id NOT IN (${[...scope].map(() => '?').join(',')}))`, ...scope);
    }
    const page = await filter.page<Plan>(access.tx, planFields, 'training_plans', 'due_at, name', query);
    const now = await this.now(access);
    const draftIds = page.items.filter((plan) => plan.status === 'DRAFT').map((plan) => plan.id);
    const history = draftIds.length ? await this.approvalSnapshots(access, draftIds) : new Map();
    return { ...page, items: page.items.map((plan) => plan.status === 'DRAFT'
      ? history.get(plan.id) : this.summary(plan, this.approvalCommands(access, plan, now))).filter(Boolean) };
  }

  async members(access: OrganizationAccess, id: string, query: PlanMembersDto) {
    const plan = await this.loadPlan(access, id);
    if (plan.ownerId === access.actorId) {
      await this.requirePlanScope(access, plan, await access.departments(manage));
    } else {
      await this.requireApprovalRead(access, plan);
    }
    const { page = 1, pageSize = 20 } = query;
    if (plan.status === 'DRAFT') return { items: [], total: 0, page, pageSize };
    const filter = new ListFilter(query, ['e.display_name', 'e.employee_no']);
    filter.add('m.plan_id = ?', id);
    if (query.deptId) filter.add('m.dept_snapshot_id = ?', query.deptId);
    if (query.outcome) filter.add('r.outcome = ?', query.outcome);
    const [tasks] = await access.tx.query(`SELECT COUNT(*) AS total FROM template_stages s
      JOIN template_tasks k ON k.stage_id = s.id WHERE s.template_version_id = ?`, [plan.templateVersionId]);
    const result = await filter.page<MemberSnapshot & { completedCount: number | null; totalCount: number | null; outcome: string | null }>(
      access.tx, `m.id AS id,m.employee_id AS employeeId,e.display_name AS employeeName,
      m.dept_snapshot_id AS deptSnapshotId,m.dept_snapshot_name AS deptSnapshotName,m.mentor_user_id AS mentorUserId,
      i.completed_count AS completedCount,i.total_count AS totalCount,r.outcome`,
      `plan_members m JOIN employees e ON e.id=m.employee_id LEFT JOIN learning_instances i ON i.plan_member_id=m.id
      LEFT JOIN training_results r ON r.instance_id=i.id`, 'e.employee_no, m.id', query);
    return { ...result, items: result.items.map((item) => ({
      ...item, completedCount: item.completedCount ?? 0, totalCount: item.totalCount ?? Number(tasks.total),
    })) };
  }

  async publish(access: OrganizationAccess, id: string, revision: number, key: string, requestId: string, previewId?: string) {
    const direct = previewId !== undefined;
    const permission = direct ? directPublishPermission : publishPermission;
    const scope = await access.departments(permission);
    const managementScope = await access.departments(manage);
    const plan = await this.loadPlan(access, id, true);
    if (plan.ownerId !== access.actorId) notFound();
    await this.requirePlanScope(access, plan, managementScope);
    await this.requirePlanScope(access, plan, scope);
    if (direct ? plan.mode !== 'QUICK' : plan.mode !== 'PHASED') conflict('培训模式与发布命令不一致');
    const command = direct ? 'DIRECT_PUBLISH' : 'PUBLISH';
    const payload = this.digest({ revision, previewId });
    const existing = await this.idempotency(access, command, id, key, payload);
    if (existing) return { replay: true, result: this.publishReceipt(plan, await this.findJob(access, existing)) };
    const [accepted]: JobRecord[] = await access.tx.query(`SELECT ${jobFields} FROM async_jobs
      WHERE type = 'PLAN_PUBLISH' AND business_key = ?`, ['publish:' + id]);
    if (accepted) {
      const [original] = await access.tx.query(`SELECT id FROM idempotency_records
        WHERE command = ? AND resource_key = ? AND response_ref = ? AND payload_hash = ? LIMIT 1`,
      [command, id, accepted.id, payload]);
      if (!original) conflict('计划已经受理下发，请查看原作业');
      await this.recordIdempotency(access, command, id, key, payload, accepted.id);
      return { replay: true, result: this.publishReceipt(plan, accepted) };
    }
    if (!process.env.ELTD_REDIS_URL?.trim()) throw apiError(503, 'SERVICE_UNAVAILABLE', '培训下发队列尚未配置');
    if (plan.status !== (direct ? 'DRAFT' : 'APPROVED')) conflict('当前计划状态无法下发');
    this.checkRevision(plan, revision);
    this.requirePublishDeadline(plan, await this.now(access));
    validate(plan.startAt && plan.dueAt, '请填写培训起止时间');
    if (plan.revision > 4294967293) conflict('计划剩余修订数不足以执行下发');
    let templateVersionId = plan.templateVersionId;
    let count: number;
    if (direct) {
      validate(plan.config.selection && plan.config.courseVersionIds?.length, '请配置课程版本与参与员工');
      const members = await this.verifyPreview(access, plan, previewId, plan.config.selection);
      templateVersionId = await this.privateDefinition(access, plan, plan.config.courseVersionIds);
      await access.tx.query(`INSERT INTO plan_members
        (id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot) VALUES ?`,
      [members.map((member) => [randomUUID(), id, member.id, member.deptId, member.deptName, member.positionId])]);
      count = members.length;
    } else {
      const frozen: { id: string; mentorId: string | null }[] = await access.tx.query(
        'SELECT employee_id AS id,mentor_user_id AS mentorId FROM plan_members WHERE plan_id = ? ORDER BY employee_id', [id]);
      validate(frozen.length, '冻结成员名单缺失');
      const members = await this.currentMembers(access, frozen.map(({ id: employeeId }) => employeeId));
      for (const mentorId of new Set(frozen.flatMap((member) => member.mentorId ? [member.mentorId] : []))) {
        const assigned = new Set(frozen.filter((member) => member.mentorId === mentorId).map(({ id: employeeId }) => employeeId));
        const learners = members.filter((member) => assigned.has(member.id));
        validate(!learners.some(({ userId }) => userId === mentorId), '导师不能审核自己的实践任务');
        await this.requireAssignee(access, mentorId, mentorPermission, learners);
      }
      count = frozen.length;
    }
    const jobId = randomUUID();
    await access.tx.query(`INSERT INTO async_jobs
      (id,type,business_key,requester_id,plan_id,input_json,expected_count,next_dispatch_at,created_at)
      VALUES (?,'PLAN_PUBLISH',?,?,?,JSON_OBJECT('templateVersionId',?),?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))`,
    [jobId, 'publish:' + id, access.actorId, id, templateVersionId, count]);
    const changed = await access.tx.query(`UPDATE training_plans SET status = 'PUBLISHING',revision = revision + 1,
      template_version_id = ?,review_until = ? WHERE id = ? AND status = ? AND revision = ? AND UTC_TIMESTAMP(3) < due_at`,
    [templateVersionId, direct ? plan.dueAt : plan.reviewUntil, id, plan.status, revision]);
    if (!changed.affectedRows) this.requirePublishDeadline(plan, await this.now(access));
    if (!changed.affectedRows) conflict('计划状态已变更');
    await this.recordIdempotency(access, command, id, key, payload, jobId);
    await recordAudit(access, requestId, command, 'TRAINING_PLAN', id, { revision: revision + 1, jobId, previewId, templateVersionId, count });
    return { replay: false, result: this.publishReceipt(await this.loadPlan(access, id), await this.findJob(access, jobId)) };
  }

  async job(access: OrganizationAccess, id: string) {
    const job = await this.findJob(access, id);
    const plan = await this.loadPlan(access, job.planId);
    if (plan.ownerId !== access.actorId) notFound();
    await this.requireFrozenScope(access, plan.id, await access.departments(manage));
    const permission = plan.mode === 'QUICK' ? directPublishPermission : publishPermission;
    let mayRetry = false;
    if (plan.status === 'PUBLISH_FAILED' && this.isRecoverable(job) && job.attempt < 4294967295 && plan.revision <= 4294967293
      && process.env.ELTD_REDIS_URL?.trim() && plan.dueAt && plan.dueAt > await this.now(access)) {
      try {
        await this.requireFrozenScope(access, plan.id, await access.departments(permission));
        mayRetry = true;
      } catch (error) {
        if (!(error instanceof HttpException) || error.getStatus() !== 403) throw error;
      }
    }
    return { ...job, retryable: mayRetry, allowedCommands: mayRetry ? ['RETRY'] : [] };
  }

  async retry(access: OrganizationAccess, id: string, expectedAttempt: number, key: string, requestId: string) {
    const peek = await this.findJob(access, id);
    const plan = await this.loadPlan(access, peek.planId, true);
    if (plan.ownerId !== access.actorId) notFound();
    await this.requireFrozenScope(access, plan.id, await access.departments(manage));
    await this.requireFrozenScope(access, plan.id, await access.departments(plan.mode === 'QUICK' ? directPublishPermission : publishPermission));
    const job = await this.findJob(access, id, true);
    const payload = this.digest({ expectedAttempt });
    const existing = await this.idempotency(access, 'RETRY_PUBLISH', id, key, payload);
    if (existing) return { replay: true, result: await this.job(access, id) };
    this.requirePublishDeadline(plan, await this.now(access), id);
    if (job.attempt !== expectedAttempt || !this.isRecoverable(job) || plan.status !== 'PUBLISH_FAILED') conflict('作业不可重试或执行批次已变更');
    if (job.attempt >= 4294967295 || plan.revision > 4294967293) conflict('作业或计划修订数已达到上限');
    if (!process.env.ELTD_REDIS_URL?.trim()) throw apiError(503, 'SERVICE_UNAVAILABLE', '培训下发队列尚未配置');
    const changed = await access.tx.query(`UPDATE training_plans SET status = 'PUBLISHING', revision = revision + 1
      WHERE id = ? AND UTC_TIMESTAMP(3) < due_at`, [plan.id]);
    if (!changed.affectedRows) this.requirePublishDeadline(plan, await this.now(access), id);
    if (!changed.affectedRows) conflict('计划状态已变更');
    await access.tx.query(`UPDATE async_jobs SET status = 'RETRY_PENDING',attempt = attempt + 1,last_error_code = NULL,
      started_at = NULL,finished_at = NULL,next_dispatch_at = UTC_TIMESTAMP(3) WHERE id = ?`, [id]);
    await this.recordIdempotency(access, 'RETRY_PUBLISH', id, key, payload, id);
    await recordAudit(access, requestId, 'RETRY_PUBLISH', 'JOB', id, { planId: plan.id, attempt: job.attempt + 1 });
    return { replay: false, result: await this.job(access, id) };
  }

  private date(value: string | null) {
    if (value === null) return null;
    const date = new Date(value);
    validate(Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 1000 && date.getUTCFullYear() <= 9999, '培训时间超出支持范围');
    return date;
  }

  private digest(value: unknown) {
    return createHash('sha256').update(JSON.stringify(value)).digest();
  }

  private async idempotency(access: OrganizationAccess, command: string, id: string, key: string, payload: Buffer) {
    validate(typeof key === 'string' && /^[!-~]{1,128}$/.test(key), '请提供有效的 Idempotency-Key');
    const [row]: { payloadHash: Buffer; responseRef: string }[] = await access.tx.query(`SELECT payload_hash AS payloadHash,response_ref AS responseRef
      FROM idempotency_records WHERE actor_id = ? AND command = ? AND resource_key = ? AND idempotency_key = ?`,
    [access.actorId, command, id, key]);
    if (row && !row.payloadHash.equals(payload)) throw apiError(409, 'IDEMPOTENCY_KEY_REUSED', '幂等标识已用于其他请求内容');
    return row?.responseRef;
  }

  private recordIdempotency(access: OrganizationAccess, command: string, resourceId: string, key: string, payload: Buffer, jobId: string) {
    return access.tx.query(`INSERT INTO idempotency_records
      (id,actor_id,command,resource_key,idempotency_key,payload_hash,response_ref,created_at) VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(3))`,
    [randomUUID(), access.actorId, command, resourceId, key, payload, jobId]);
  }

  private async findJob(access: OrganizationAccess, id: string, lock = false): Promise<JobRecord> {
    const [job]: JobRecord[] = await access.tx.query(`SELECT ${jobFields} FROM async_jobs WHERE id = ? AND type = 'PLAN_PUBLISH'${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!job) notFound();
    return job;
  }

  private publishReceipt(plan: Plan, job: JobRecord) {
    return { id: plan.id, status: plan.status, revision: plan.revision, jobId: job.id, jobStatus: job.status };
  }

  private isRecoverable(job: JobRecord) {
    return job.status === 'FAILED' && ['PROCESSING_FAILED','TRANSIENT_DEPENDENCY_FAILURE','DISPATCH_EXHAUSTED'].includes(job.failureReason ?? '');
  }

  private requirePublishDeadline(plan: Plan, now: Date, jobId?: string) {
    if (plan.dueAt && now >= plan.dueAt) {
      const error = apiError(409, 'PUBLISH_DEADLINE_EXCEEDED', '培训已到截止时间，不能下发或重试');
      throw new HttpException({ ...error.getResponse() as object, data: { reason: 'PUBLISH_DEADLINE_EXCEEDED', dueAt: plan.dueAt, jobId } }, 409);
    }
  }

  private async privateDefinition(access: OrganizationAccess, plan: Plan, courseIds: string[]) {
    const rows: { id: string; title: string }[] = await access.tx.query(`SELECT cv.id,cv.title FROM course_versions cv
      JOIN courses c ON c.id = cv.course_id WHERE cv.id IN (?) AND ${availableCourseVersion} ORDER BY cv.id FOR UPDATE`, [courseIds]);
    if (!courseIds.length || rows.length !== courseIds.length) throw apiError(409, 'RESOURCE_UNAVAILABLE', '部分课程版本不可用于新培训');
    const titles = new Map(rows.map(({ id, title }) => [id, title]));
    const templateId = randomUUID(), versionId = randomUUID(), stageId = randomUUID();
    await access.tx.query("INSERT INTO templates (id,name,visibility,owner_plan_id) VALUES (?,?,'PLAN_PRIVATE',?)", [templateId, plan.name, plan.id]);
    await access.tx.query(`INSERT INTO template_versions (id,template_id,version_no,status,name_snapshot,description,published_at)
      VALUES (?,?,1,'PUBLISHED',?,'',UTC_TIMESTAMP(3))`, [versionId, templateId, plan.name]);
    await access.tx.query("INSERT INTO template_stages (id,template_version_id,sort_order,title) VALUES (?,?,1,'课程学习')", [stageId, versionId]);
    await access.tx.query('INSERT INTO template_tasks (id,stage_id,sort_order,type,title,course_version_id) VALUES ?',
      [courseIds.map((courseId, index) => [randomUUID(), stageId, index + 1, 'READ', titles.get(courseId), courseId])]);
    return versionId;
  }

  private async currentMembers(access: OrganizationAccess, ids: string[]) {
    const members: FrozenMember[] = await access.tx.query(`SELECT ${rosterFields}, d.name AS deptName FROM ${roster}
      JOIN departments d ON d.id = e.dept_id WHERE e.id IN (?) AND e.status = 'ACTIVE' ORDER BY e.id`, [ids]);
    if (members.length !== ids.length) throw apiError(409, 'SELECTION_CHANGED', '部分员工已停用或未绑定可用账号，请重新选择', 40903);
    return members;
  }

  private async verifyPreview(access: OrganizationAccess, plan: Plan, previewId: string, selection: ExplicitSelectionDto) {
    const [preview]: { selectionHash: Buffer; memberHash: Buffer; memberCount: number; expiresAt: Date }[] = await access.tx.query(`
      SELECT selection_hash AS selectionHash, member_hash AS memberHash, member_count AS memberCount, expires_at AS expiresAt
      FROM employee_selection_previews WHERE id = ? AND actor_id = ? AND plan_id = ? AND plan_revision = ?`,
    [previewId, access.actorId, plan.id, plan.revision]);
    if (!preview || preview.expiresAt <= await this.now(access)) {
      throw apiError(409, 'PREVIEW_EXPIRED', '名单预览已失效，请重新预览');
    }
    const members = await this.currentMembers(access, selection.ids);
    if (preview.memberCount !== members.length || !preview.selectionHash.equals(this.digest({ mode: 'EXPLICIT', ids: selection.ids }))
      || !preview.memberHash.equals(this.digest(members))) {
      throw apiError(409, 'SELECTION_CHANGED', '员工名单已变化，请重新预览', 40903);
    }
    return members;
  }

  private async requireAssignee(access: OrganizationAccess, userId: string, permission: string, members: FrozenMember[]) {
    const [user] = await access.tx.query("SELECT id FROM users WHERE id = ? AND status = 'ACTIVE'", [userId]);
    validate(user, '审批人或导师账号已不可用');
    const scope = await new OrganizationAccess(access.tx, userId).departments(permission);
    if (scope && members.some(({ deptId }) => !scope.has(deptId))) forbidden();
  }

  private async now(access: OrganizationAccess): Promise<Date> {
    const [clock] = await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now');
    return clock.now;
  }

  private requireBeforeDue(plan: Plan, now: Date) {
    if (!plan.dueAt || plan.dueAt <= now) throw apiError(409, 'REVIEW_WINDOW_CLOSED', '已达到培训截止时间，无法提交或审批');
  }

  private nextRevision(plan: Plan) {
    if (plan.revision >= 4294967295) conflict('计划修订数已达到上限');
    return plan.revision + 1;
  }

  private async recordApproval(access: OrganizationAccess, plan: Plan, revision: number, action: ApprovalAction,
    reason: string | null, requestId?: string) {
    const eventId = randomUUID();
    await access.tx.query(`INSERT INTO plan_approvals (id,plan_id,submission_revision,actor_id,action,reason,created_at)
      VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(3))`, [eventId, plan.id, revision, access.actorId, action, reason]);
    if (action === 'APPROVE' || action === 'REJECT') {
      const summary = this.summary(plan, []);
      await recordAudit(access, requestId ?? eventId, 'TRAINING_PLAN_' + action, 'PLAN_APPROVAL', eventId,
        { ...summary, revision: plan.revision + 1, status: action === 'APPROVE' ? 'APPROVED' : 'DRAFT' });
    }
  }

  private async approvalSnapshots(access: OrganizationAccess, planIds: string[]) {
    const rows: { planId: string; summary: ReturnType<PlanService['summary']> }[] = await access.tx.query(`
      SELECT a.plan_id AS planId, l.safe_detail AS summary FROM plan_approvals a JOIN audit_logs l ON l.resource_id = a.id
        AND l.resource_type = 'PLAN_APPROVAL' WHERE a.plan_id IN (?) AND a.actor_id = ?
        AND a.action IN ('APPROVE','REJECT') ORDER BY a.submission_revision,a.id`, [planIds, access.actorId]);
    return new Map(rows.map(({ planId, summary }) => [planId, summary]));
  }

  private async loadPlan(access: OrganizationAccess, id: string, lock = false): Promise<Plan> {
    const [plan]: Plan[] = await access.tx.query(`SELECT ${planFields} FROM training_plans WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!plan) notFound();
    return plan;
  }

  private async ownedPlan(access: OrganizationAccess, id: string, scope: Scope): Promise<Plan> {
    const plan = await this.loadPlan(access, id);
    if (plan.ownerId !== access.actorId) notFound();
    if (plan.status !== 'DRAFT') conflict('只有草稿可执行该操作');
    await this.requirePlanScope(access, plan, scope);
    return plan;
  }

  private async requirePlanScope(access: OrganizationAccess, plan: Plan, scope: Scope) {
    if (plan.status !== 'DRAFT') {
      await this.requireFrozenScope(access, plan.id, scope);
    } else if (plan.config.selection) {
      await this.requireSelectionScope(access, plan.config.selection.ids, scope);
    }
  }

  private async requireFrozenScope(access: OrganizationAccess, id: string, scope: Scope) {
    const rows: { deptId: string }[] = await access.tx.query(`SELECT e.dept_id AS deptId FROM plan_members m
      JOIN employees e ON e.id = m.employee_id WHERE m.plan_id = ?`, [id]);
    if (scope && rows.some(({ deptId }) => !scope.has(deptId))) forbidden();
    return rows.length;
  }

  private async requireApprovalRead(access: OrganizationAccess, plan: Plan) {
    if (plan.status === 'DRAFT' || plan.approverId !== access.actorId) {
      notFound();
    }
    const scope = await access.departments(approve);
    if (!await this.requireFrozenScope(access, plan.id, scope)) notFound();
  }

  private async requireSelectionScope(access: OrganizationAccess, ids: string[], scope: Scope) {
    const rows: { deptId: string }[] = await access.tx.query('SELECT dept_id AS deptId FROM employees WHERE id IN (?)', [ids]);
    if (rows.length !== ids.length || (scope && rows.some(({ deptId }) => !scope.has(deptId)))) forbidden();
  }

  private async requireCandidate(access: OrganizationAccess, userId: string | null, scope: Scope, permission: string) {
    if (!userId) return;
    const [user]: { deptId: string | null }[] = await access.tx.query(`SELECT e.dept_id AS deptId FROM users u
      LEFT JOIN employees e ON e.user_id = u.id AND e.status = 'ACTIVE' WHERE u.id = ? AND u.status = 'ACTIVE'`, [userId]);
    if (!user) forbidden();
    if (!scope || (user.deptId && scope.has(user.deptId))) return;
    const candidateScope = await new OrganizationAccess(access.tx, userId).departments(permission);
    if (candidateScope && ![...scope].some((deptId) => candidateScope.has(deptId))) forbidden();
  }

  private checkRevision(plan: Plan, revision: number) {
    if (plan.revision !== revision) throw apiError(409, 'VERSION_CONFLICT', '计划草稿已更新，请重新加载', 40901);
  }

  private ownerCommands(plan: Plan) {
    if (plan.status === 'DRAFT') return plan.mode === 'PHASED' ? ['EDIT', 'SUBMIT'] : ['EDIT'];
    return ['PENDING', 'APPROVED'].includes(plan.status) ? ['WITHDRAW'] : [];
  }

  private approvalCommands(access: OrganizationAccess, plan: Plan, now: Date) {
    return plan.status === 'PENDING' && plan.dueAt && plan.dueAt > now && plan.approverId === access.actorId
      && plan.ownerId !== access.actorId ? ['APPROVE', 'REJECT'] : [];
  }

  private summary({ id, name, mode, status, revision, ownerId, startAt, dueAt, reviewUntil }: Plan, allowedCommands: string[]) {
    return { id, name, mode, status, revision, ownerId, startAt, dueAt, reviewUntil, allowedCommands };
  }

  private async detail(access: OrganizationAccess, plan: Plan, owner: boolean, approver: boolean) {
    const { name, revision, startAt, dueAt, createdBy, templateVersionId, approverId, mentorId, activatedAt, closedAt } = plan;
    const base = { name, revision, startAt, dueAt, selection: plan.config.selection };
    const draft = plan.mode === 'QUICK' ? { ...base, courseVersionIds: plan.config.courseVersionIds } :
      { ...base, templateVersionId, approverId, mentorId, reviewGraceDays: plan.config.reviewGraceDays };
    const approvals = await access.tx.query(`SELECT id,actor_id AS actorId,submission_revision AS submissionRevision,action,reason,created_at AS createdAt
      FROM plan_approvals WHERE plan_id = ? ORDER BY submission_revision, created_at, FIELD(action,'SUBMIT','APPROVE','REJECT','WITHDRAW'), id`, [plan.id]);
    const memberCount = plan.status === 'DRAFT' ? 0 : await this.requireFrozenScope(access, plan.id, null);
    const allowed = owner ? this.ownerCommands(plan) : approver ? this.approvalCommands(access, plan, await this.now(access)) : [];
    const publishing = plan.status === 'APPROVED' && plan.mode === 'PHASED' ? 'PUBLISH' :
      plan.status === 'DRAFT' && plan.mode === 'QUICK' ? 'DIRECT_PUBLISH' : null;
    if (owner && publishing && process.env.ELTD_REDIS_URL?.trim()) {
      try {
        const scope = await access.departments(publishing === 'PUBLISH' ? publishPermission : directPublishPermission);
        await this.requirePlanScope(access, plan, scope);
        if (!plan.dueAt || plan.dueAt > await this.now(access)) allowed.push(publishing);
      } catch (error) {
        if (!(error instanceof HttpException) || error.getStatus() !== 403) throw error;
      }
    }
    const [job] = await access.tx.query("SELECT id FROM async_jobs WHERE type = 'PLAN_PUBLISH' AND business_key = ?", ['publish:' + plan.id]);
    if (owner && plan.status === 'ACTIVE') {
      try {
        const scope = await access.departments('training:plan:close');
        const count = await this.requireFrozenScope(access, plan.id, scope);
        const [progress] = await access.tx.query(`SELECT COUNT(i.id) AS instances,COALESCE(SUM(i.status='COMPLETED'),0) AS completed
          FROM plan_members m LEFT JOIN learning_instances i ON i.plan_member_id=m.id WHERE m.plan_id=?`, [plan.id]);
        if (count > 0 && Number(progress.instances) === count &&
          (Number(progress.completed) === count || (plan.reviewUntil && plan.reviewUntil <= await this.now(access)))) allowed.push('CLOSE');
      } catch (error) {
        if (!(error instanceof HttpException) || error.getStatus() !== 403) throw error;
      }
    }
    return { ...this.summary(plan, allowed), createdBy, templateVersionId: plan.status === 'DRAFT' && !owner ? null : templateVersionId,
      approverId: plan.status === 'DRAFT' && !owner ? null : approverId, mentorId: plan.status === 'DRAFT' && !owner ? null : mentorId,
      activatedAt, closedAt, draft: plan.status === 'DRAFT' && owner ? draft : null, memberCount, approvals, jobId: job?.id ?? null };
  }
}
