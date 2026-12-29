// 负责培训计划从草稿、名单冻结和审批到下发的业务流转，并处理接管、换导师和作业重试。
// 通过 OrganizationAccess 在同一事务中读取当前权限、核对计划修订，再更新计划、成员、作业和审计记录。
import { HttpException, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { apiError } from '../auth/auth.errors';
import { loginName, usableAccount } from '../auth/admin-identity';
import { recordAudit } from '../common/audit';
import { conflict, Department, departmentSql, descendants, forbidden, jobReadPermission, ListFilter, notFound, OrganizationAccess, validate } from '../organization/organization-access';
import { EmployeeSelectionFilterDto, MentorAssignmentListDto, PlanApprovalListDto, PlanAssigneeOptionsDto, PlanCreateDto, PlanDraftDto, PlanEmployeeOptionsDto, PlanListDto,
  PlanMembersDto, PlanMode, PlanReasonDto, PlanRosterOptionsDto, PlanSelection, PlanSelectionDto, PlanSubmitDto, planStatuses, SelectionPreviewDto,
  PublishJobItemsDto, PublishJobsDto, ReassignMentorDto, TransferPlanOwnerDto } from './plan.dto';
import { availableCourseVersion } from './template.service';

const manage = 'training:plan:create';
export const approvePermission = 'training:plan:approve';
const approve = approvePermission;
const mentorPermission = 'practice:review';
const publishPermission = 'training:plan:publish';
const directPublishPermission = 'training:plan:direct-publish';
const transferPermission = 'training:plan:transfer-owner';
const cancelPermission = 'training:plan:cancel';
const reassignMentorPermission = 'training:plan:reassign-mentor';
const maxRevisionBeforeMentorReassignment = 4294967293;
export const closePermission = 'training:plan:close';
const terminalPlan = (status: Plan['status']) => status === 'CLOSED' || status === 'CANCELLED';
const cancellable = ['DRAFT', 'PENDING', 'APPROVED', 'PUBLISH_FAILED'] as const;
const draftScopeSql = "(status = 'DRAFT' OR COALESCE(cancelled_from_status = 'DRAFT', FALSE))";
const usesDraftScope = (plan: Plan) => plan.status === 'DRAFT' || plan.cancelledFromStatus === 'DRAFT';
const planFields = `id,name,mode,status,revision,owner_id AS ownerId,created_by AS createdBy,start_at AS startAt,
  due_at AS dueAt,review_until AS reviewUntil,template_version_id AS templateVersionId,approver_id AS approverId,
  mentor_id AS mentorId,activated_at AS activatedAt,closed_at AS closedAt,draft_config AS config,
  submitted_revision AS submittedRevision,cancelled_from_status AS cancelledFromStatus,cancellation_reason AS cancellationReason`;
type DraftConfig = { selection: PlanSelection | null; selectionDeptIds?: string[] | null; courseVersionIds?: string[]; reviewGraceDays?: number | null };
type Plan = {
  id: string; name: string; mode: PlanMode; status: typeof planStatuses[number]; revision: number; ownerId: string; createdBy: string;
  startAt: Date | null; dueAt: Date | null; reviewUntil: Date | null; templateVersionId: string | null;
  approverId: string | null; mentorId: string | null; activatedAt: Date | null; closedAt: Date | null; config: DraftConfig;
  submittedRevision: number | null; cancelledFromStatus: typeof cancellable[number] | null; cancellationReason: string | null;
};
type Employee = { id: string; displayName: string; deptId: string; employeeNo: string; positionId: string; userId: string };
const rosterFields = 'e.id, e.display_name AS displayName, e.dept_id AS deptId, e.employee_no AS employeeNo, e.position_id AS positionId, e.user_id AS userId';
const roster = "employees e JOIN users u ON u.id = e.user_id AND u.status = 'ACTIVE'";
type Scope = Set<string> | null;
type CandidateScope = { id: string; displayName: string; scopeType: 'ALL' | 'DEPARTMENT' | 'DEPARTMENT_TREE'; departmentId: string | null };
type OwnerScopes = Map<string, Map<string, Scope>>;
type TransferCursor = { id: string; name: string };
const transferBatchSize = 100;
type ApprovalAction = 'SUBMIT' | 'APPROVE' | 'REJECT' | 'WITHDRAW';
type FrozenMember = Employee & { deptName: string; positionName: string };
type MemberSnapshot = { id: string; employeeId: string; employeeName: string; deptSnapshotId: string; deptSnapshotName: string; mentorUserId: string | null };
type MentorMember = { deptId: string; userId: string | null; mentorUserId: string | null; instanceStatus: string; hasPractice: number };
const practiceExists = `EXISTS (SELECT 1 FROM learning_tasks t JOIN template_tasks k ON k.id=t.template_task_id
  WHERE t.instance_id=i.id AND k.type='PRACTICE')`;
type JobRecord = {
  id: string; type: 'PLAN_PUBLISH'; status: string; attempt: number; planId: string; requesterId: string;
  expectedCount: number; successCount: number; failedCount: number; failureReason: string | null;
  resultFileId: string | null; errorFileId: string | null; startedAt: Date | null; finishedAt: Date | null; createdAt: Date;
};
const jobFields = `id,type,status,attempt,plan_id AS planId,requester_id AS requesterId,expected_count AS expectedCount,
  success_count AS successCount,failed_count AS failedCount,last_error_code AS failureReason,result_file_id AS resultFileId,
  error_file_id AS errorFileId,started_at AS startedAt,finished_at AS finishedAt,created_at AS createdAt`;

// 整理两种名单表达，供草稿保存与预览比对使用。
function canonicalSelection(dto: PlanSelectionDto): PlanSelection {
  if (dto.mode === 'EXPLICIT') {
    validate(dto.ids && dto.filter === undefined && dto.excludedIds === undefined, '显式名单只允许填写员工 ID');
    return { mode: 'EXPLICIT', ids: [...dto.ids].sort() };
  }
  validate(dto.filter && dto.excludedIds && dto.ids === undefined, '筛选全选须填写筛选条件及排除名单');
  return { mode: 'ALL_MATCHING', filter: canonicalFilter(dto.filter), excludedIds: [...dto.excludedIds].sort() };
}

// 生成供比对使用的员工筛选条件。
function canonicalFilter({ deptId, positionId, keyword }: EmployeeSelectionFilterDto): EmployeeSelectionFilterDto {
  return { deptId, positionId, keyword, status: 'ACTIVE' };
}

// 将筛选条件转换成员工查询条件，并按需要保留部门约束。
function rosterFilter({ deptId, positionId, keyword }: EmployeeSelectionFilterDto, scope: Scope, excludedIds: string[] = []) {
  const predicates = ["e.status = 'ACTIVE'"];
  const values: (string | string[])[] = [];
  if (scope) {
    predicates.push(scope.size ? 'e.dept_id IN (?)' : '1 = 0');
    if (scope.size) values.push([...scope]);
  }
  if (deptId) {
    predicates.push(`e.dept_id IN (
      WITH RECURSIVE selected_departments AS (
        SELECT id FROM departments WHERE id = ?
        UNION ALL SELECT d.id FROM departments d JOIN selected_departments p ON d.parent_id = p.id
      ) SELECT id FROM selected_departments
    )`);
    values.push(deptId);
  }
  if (positionId) { predicates.push('e.position_id = ?'); values.push(positionId); }
  if (keyword) { predicates.push('(LOCATE(?, e.display_name) > 0 OR LOCATE(?, e.employee_no) > 0)'); values.push(keyword, keyword); }
  if (excludedIds.length) { predicates.push('e.id NOT IN (?)'); values.push(excludedIds); }
  return { where: 'WHERE ' + predicates.join(' AND '), values };
}

// JSON 提取使用 Unicode 默认排序规则，UUID 和搜索文本须分别与员工列的规则一致。
const draftMatchingFilter = `
  e.status = 'ACTIVE'
  AND (JSON_TYPE(JSON_EXTRACT(training_plans.draft_config,'$.selectionDeptIds')) = 'NULL'
    OR JSON_CONTAINS(training_plans.draft_config, JSON_QUOTE(e.dept_id), '$.selectionDeptIds'))
  AND (JSON_VALUE(training_plans.draft_config,'$.selection.filter.deptId') IS NULL OR EXISTS (
    WITH RECURSIVE department_ancestors AS (
      SELECT id, parent_id FROM departments WHERE id = e.dept_id
      UNION ALL SELECT d.id, d.parent_id FROM departments d JOIN department_ancestors a ON d.id = a.parent_id
    )
    SELECT 1 FROM department_ancestors
    WHERE id = CONVERT(JSON_VALUE(training_plans.draft_config,'$.selection.filter.deptId') USING ascii) COLLATE ascii_bin
  ))
  AND COALESCE(CONVERT(JSON_VALUE(training_plans.draft_config,'$.selection.filter.positionId') USING ascii) COLLATE ascii_bin,e.position_id) = e.position_id
  AND (JSON_VALUE(training_plans.draft_config,'$.selection.filter.keyword') IS NULL
    OR LOCATE(JSON_VALUE(training_plans.draft_config,'$.selection.filter.keyword') COLLATE utf8mb4_0900_ai_ci,e.display_name) > 0
    OR LOCATE(JSON_VALUE(training_plans.draft_config,'$.selection.filter.keyword') COLLATE utf8mb4_0900_ai_ci,e.employee_no) > 0)
  AND NOT JSON_CONTAINS(training_plans.draft_config, JSON_QUOTE(e.id), '$.selection.excludedIds')`;

// 已激活计划的后续职责是关闭归档，未激活计划仍需要对应模式的下发权限。
function ownerOperation(plan: Pick<Plan, 'mode' | 'status'>) {
  if (plan.status === 'ACTIVE') return closePermission;
  return plan.mode === 'QUICK' ? directPublishPermission : publishPermission;
}

// 逐批核对候选资格，返回准确总数并仅保留当前页。
async function pageEligible<T extends TransferCursor, Item>(page: number, pageSize: number,
  load: (after: TransferCursor | undefined) => Promise<T[]>, filter: (batch: T[]) => Promise<Item[]>) {
  const offset = (page - 1) * pageSize;
  const items: Item[] = [];
  let total = 0;
  let after: TransferCursor | undefined;
  // 用稳定游标逐批判断资格。继续计数以返回准确 total，内存只保留当前页结果。
  for (;;) {
    const batch = await load(after);
    if (!batch.length) break;
    const eligible = await filter(batch);
    if (total < offset + pageSize && total + eligible.length > offset) {
      items.push(...eligible.slice(Math.max(0, offset - total), offset + pageSize - total));
    }
    total += eligible.length;
    if (batch.length < transferBatchSize) break;
    after = batch[batch.length - 1];
  }
  return { items, total, page, pageSize };
}

@Injectable()
export class PlanService {
  // 按创建权限、组织范围和过滤条件列出可管理的计划。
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
      const placeholders = [...scope].map(() => '?').join(',');
      filter.add(`((NOT ${draftScopeSql} AND NOT EXISTS (
        SELECT 1 FROM plan_members m JOIN employees e ON e.id=m.employee_id
        WHERE m.plan_id=training_plans.id AND e.dept_id NOT IN (${placeholders})
      )) OR (${draftScopeSql} AND NOT EXISTS (SELECT 1 FROM JSON_TABLE(training_plans.draft_config, '$.selection.ids[*]'
        COLUMNS (employee_id CHAR(36) PATH '$')) AS selected
        LEFT JOIN employees e ON e.id = CONVERT(selected.employee_id USING ascii) COLLATE ascii_bin
        WHERE e.id IS NULL OR e.dept_id NOT IN (${placeholders}))
        AND (COALESCE(JSON_VALUE(draft_config,'$.selection.mode'),'') <> 'ALL_MATCHING'
          OR NOT EXISTS (SELECT 1 FROM ${roster} WHERE ${draftMatchingFilter} AND e.dept_id NOT IN (${placeholders})))))`,
      ...scope, ...scope, ...scope);
    }
    const page = await filter.page<Plan>(access.tx, planFields, 'training_plans', 'name', { page: query.page, pageSize: query.pageSize });
    return { ...page, items: page.items.map((plan) => this.summary(plan, this.ownerCommands(plan))) };
  }

  // 检查创建权限后生成初始草稿，保存最小计划信息。
  async create(access: OrganizationAccess, dto: PlanCreateDto) {
    await access.requirePermission(manage);
    const id = randomUUID();
    const config = dto.mode === 'QUICK' ? { selection: null, courseVersionIds: [] } : { selection: null, reviewGraceDays: null };
    await access.tx.query('INSERT INTO training_plans (id,name,mode,draft_config,created_by,owner_id) VALUES (?,?,?,?,?,?)',
      [id, dto.name, dto.mode, JSON.stringify(config), access.actorId, access.actorId]);
    return this.detail(access, await this.ownedPlan(access, id, null), true, false);
  }

  // 根据计划归属及审批权限读取详情和当前操作。
  async get(access: OrganizationAccess, id: string) {
    const plan = await this.loadPlan(access, id);
    if (plan.ownerId === access.actorId) {
      await this.requirePlanScope(access, plan, await access.departments(manage));
      return this.detail(access, plan, true, false);
    }
    if (await this.canTransfer(access, plan)) {
      const detail = await this.detail(access, plan, false, plan.approverId === access.actorId && await this.mayApproveRead(access, plan));
      detail.allowedCommands.push('TRANSFER_OWNER');
      return detail;
    }
    await this.requireApprovalRead(access, plan);
    return this.detail(access, plan, false, true);
  }

  // 在当前负责人范围内校验修订、模式字段、资源及选人条件，再更新草稿。
  async save(access: OrganizationAccess, id: string, dto: PlanDraftDto) {
    const scope = await access.departments(manage);
    const plan = await this.ownedPlan(access, id, scope);
    this.checkRevision(plan, dto.revision);
    validate(dto.revision < 4294967295, '计划修订数已达到上限');
    const startAt = this.date(dto.startAt);
    const dueAt = this.date(dto.dueAt);
    validate(!startAt || !dueAt || startAt < dueAt, '开始时间必须早于培训截止时间');
    const selection = dto.selection ? canonicalSelection(dto.selection) : null;
    const rosterScope = selection ? await access.sharedDepartments(manage, 'employee:read') : scope;
    if (selection?.mode === 'EXPLICIT') await this.requireSelectionScope(access, selection.ids, rosterScope);
    const config: DraftConfig = { selection };
    if (selection?.mode === 'ALL_MATCHING') {
      const sameFilter = plan.config.selection?.mode === 'ALL_MATCHING' &&
        this.digest(selection.filter).equals(this.digest(canonicalFilter(plan.config.selection.filter)));
      // 固定首次保存时的部门授权上限，跟随员工变动重算名单。换负责人或只改排除项不会扩大查询范围。
      config.selectionDeptIds = sameFilter ? plan.config.selectionDeptIds : rosterScope && [...rosterScope].sort();
      if (selection.filter.deptId && rosterScope && !rosterScope.has(selection.filter.deptId)) forbidden();
    }
    const { courseVersionIds, templateVersionId, approverId, mentorId, reviewGraceDays } = dto;
    if (plan.mode === 'QUICK') {
      validate(courseVersionIds && [templateVersionId, approverId, mentorId, reviewGraceDays].every((value) => value === undefined),
        '快速培训草稿须填写课程版本列表');
      config.courseVersionIds = courseVersionIds;
      if (courseVersionIds.length) {
        await access.requirePermission('resource:read');
        const [row] = await access.tx.query('SELECT COUNT(*) AS total FROM course_versions WHERE id IN (?) AND status <> ?', [courseVersionIds, 'DRAFT']);
        validate(Number(row.total) === courseVersionIds.length, '部分课程版本不存在或尚未发布');
      }
    } else {
      validate(courseVersionIds === undefined && templateVersionId !== undefined && approverId !== undefined
        && mentorId !== undefined && reviewGraceDays !== undefined, '阶段培养草稿须填写模板、审批人、导师和审核宽限期');
      config.reviewGraceDays = reviewGraceDays;
      if (templateVersionId) {
        await access.requirePermission('training:template:read');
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

  // 根据草稿修订和实时人员计算名单，存储摘要及有效期，返回样本和人数。
  async preview(access: OrganizationAccess, dto: SelectionPreviewDto) {
    const scope = await access.departments(manage);
    const plan = await this.ownedPlan(access, dto.planId, scope);
    this.checkRevision(plan, dto.revision);
    const selection = canonicalSelection(dto.selection);
    if (!plan.config.selection || !this.digest(selection).equals(this.digest(canonicalSelection(plan.config.selection)))) {
      throw apiError(409, 'SELECTION_CHANGED', '请保存当前名单后重新预览', 40903);
    }
    const members = await this.currentMembers(access, plan, selection);
    if (selection.mode === 'EXPLICIT' && members.length !== selection.ids.length) {
      throw apiError(409, 'SELECTION_CHANGED', '部分员工已停用或未绑定可用账号，请重新选择', 40903);
    }
    validate(members.length > 0 && members.length <= 1000, '名单须包含 1–1000 位有效员工，请调整筛选或排除人员');
    const [clock] = await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 10 MINUTE) AS expiresAt');
    const previewId = randomUUID();
    await access.tx.query(`INSERT INTO employee_selection_previews
      (id,actor_id,plan_id,plan_revision,selection_hash,member_hash,member_count,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    [previewId, access.actorId, plan.id, plan.revision, this.digest(selection), this.memberDigest(members), members.length, clock.expiresAt, clock.now]);
    return { previewId, count: members.length, expiresAt: clock.expiresAt,
      sample: members.slice(0, 20).map(({ id, displayName, deptId }) => ({ id, displayName, deptId })) };
  }

  // 在操作授权范围内分页选人，部门条件可覆盖下级部门。
  async employees(access: OrganizationAccess, query: PlanRosterOptionsDto) {
    let scope = await access.sharedDepartments(manage, 'employee:read');
    if (query.planId) {
      const plan = await this.ownedPlan(access, query.planId, scope);
      const { selection, selectionDeptIds } = plan.config;
      // 同一筛选分页展示时沿用保留的部门上限，接管后只勾选确实会进入预览的员工。
      if (selection?.mode === 'ALL_MATCHING' && selectionDeptIds !== null &&
          this.digest(canonicalFilter(selection.filter)).equals(this.digest(canonicalFilter(query)))) {
        const permitted = selectionDeptIds ?? [];
        const actorScope = scope;
        scope = new Set(actorScope ? permitted.filter((deptId) => actorScope.has(deptId)) : permitted);
      }
    }
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    if (scope?.size === 0) return { items: [], total: 0, page, pageSize };
    const { where, values } = rosterFilter(query, scope);
    const [[{ total }], items] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total FROM ${roster} ${where}`, values),
      access.tx.query(`SELECT ${rosterFields} FROM ${roster} ${where} ORDER BY e.employee_no,e.id LIMIT ? OFFSET ?`,
        [...values, pageSize, (page - 1) * pageSize]),
    ]);
    return { items, total: Number(total), page, pageSize };
  }

  // 提供培训计划选人需要的部门和岗位筛选数据。
  async employeeFilters(access: OrganizationAccess) {
    const scope = await access.sharedDepartments(manage, 'employee:read');
    if (scope?.size === 0) return { departments: [], positions: [] };
    const { where, values } = rosterFilter({}, scope);
    const [departments, positions] = await Promise.all([
      access.tx.query(`SELECT id,name,${scope ? 'IF(parent_id IN (?),parent_id,NULL)' : 'parent_id'} AS parentId
        FROM departments ${scope ? 'WHERE id IN (?)' : ''} ORDER BY name,id`, scope ? [[...scope], [...scope]] : []),
      access.tx.query(`SELECT DISTINCT p.id,p.name FROM ${roster} JOIN positions p ON p.id=e.position_id ${where} ORDER BY p.name,p.id`, values),
    ]);
    return { departments, positions };
  }

  // 按现有计划模式返回可引用的课程版本或已发布模板。
  async definitions(access: OrganizationAccess, id: string, query: PlanEmployeeOptionsDto) {
    const plan = await this.ownedPlan(access, id, await access.departments(manage));
    if (plan.mode === 'QUICK') return this.courseOptions(access, query);
    await access.requirePermission('training:template:read');
    const filter = new ListFilter(query, ['v.name_snapshot']);
    filter.add(`v.status = 'PUBLISHED' AND t.visibility = 'REUSABLE' AND t.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM template_stages s JOIN template_tasks k ON k.stage_id = s.id
        JOIN course_versions cv ON cv.id = k.course_version_id JOIN courses c ON c.id = cv.course_id
        WHERE s.template_version_id = v.id AND NOT (${availableCourseVersion}))`);
    return filter.page<{ id: string; title: string; versionNo: number }>(access.tx,
      'v.id AS id, v.name_snapshot AS title, v.version_no AS versionNo', 'template_versions v JOIN templates t ON t.id = v.template_id',
      'v.name_snapshot, v.version_no DESC, v.id', query);
  }

  // 查询快速计划创建时可选的课程版本。
  async quickCourseOptions(access: OrganizationAccess, query: PlanEmployeeOptionsDto) {
    await access.requirePermission(manage);
    await access.requirePermission(directPublishPermission);
    return this.courseOptions(access, query);
  }

  // 从当前可用的已发布课程版本中筛选候选。
  private async courseOptions(access: OrganizationAccess, query: PlanEmployeeOptionsDto) {
    await access.requirePermission('resource:read');
    const filter = new ListFilter(query, ['cv.title']);
    filter.add(availableCourseVersion);
    return filter.page<{ id: string; title: string; versionNo: number }>(access.tx,
      'cv.id AS id, cv.title, cv.version_no AS versionNo', 'course_versions cv JOIN courses c ON c.id = cv.course_id',
      'cv.title, cv.version_no DESC, cv.id', query);
  }

  // 根据计划名单与角色范围筛选可担任审批人或导师的账号。
  async assignees(access: OrganizationAccess, id: string, { kind, keyword, page = 1, pageSize = 20 }: PlanAssigneeOptionsDto) {
    const scope = await access.departments(manage);
    const plan = await this.ownedPlan(access, id, scope);
    validate(plan.mode === 'PHASED', '只有阶段培养计划可配置审批人和导师');
    const rows: CandidateScope[] = await access.tx.query(`
      SELECT u.id,u.display_name AS displayName,s.scope_type AS scopeType,s.department_id AS departmentId
      FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id AND r.status = 'ACTIVE'
      JOIN role_permissions rp ON rp.role_id = r.id JOIN permissions p ON p.id = rp.permission_id
      JOIN role_scopes s ON s.user_role_id = ur.id
      WHERE ${usableAccount} AND p.code = ? ${kind === 'APPROVER' ? 'AND u.id <> ?' : ''}
        ${keyword ? `AND (LOCATE(?,u.display_name) > 0 OR LOCATE(?,${loginName}) > 0)` : ''}
      ORDER BY u.display_name,u.id`, [kind === 'APPROVER' ? approve : mentorPermission,
      ...(kind === 'APPROVER' ? [access.actorId] : []), ...(keyword ? [keyword, keyword] : [])]);
    const targets = await this.draftDepartments(access, plan);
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

  // 审批针对冻结后的成员和模板版本。成员写入、计划流转及审计在同一事务提交。
  async submit(access: OrganizationAccess, id: string, dto: PlanSubmitDto) {
    const plan = await this.ownedPlan(access, id, await access.departments(manage));
    this.checkRevision(plan, dto.revision);
    validate(plan.mode === 'PHASED', '仅阶段培养可提交审批');
    validate(plan.startAt && plan.dueAt && plan.approverId && plan.templateVersionId && plan.config.selection, '请完成计划时间、名单、模板和审批人配置');
    if (plan.approverId === access.actorId) forbidden();
    await access.requirePermission('training:template:read');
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
      (id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot,position_snapshot_name,mentor_user_id) VALUES ?`,
    [members.map((member) => [randomUUID(), id, member.id, member.deptId, member.deptName, member.positionId,
      member.positionName, practice ? plan.mentorId : null])]);
    const changed = await access.tx.query(`UPDATE training_plans SET status = 'PENDING', revision = ?, submitted_revision = ?, review_until = ?
      WHERE id = ? AND status = 'DRAFT' AND revision = ? AND UTC_TIMESTAMP(3) < due_at`,
    [revision, revision, reviewUntil, id, plan.revision]);
    if (!changed.affectedRows) this.requireBeforeDue(plan, await this.now(access));
    if (!changed.affectedRows) conflict('计划状态已变更');
    await this.recordApproval(access, plan, revision, 'SUBMIT', null);
    return this.detail(access, await this.loadPlan(access, id), true, false);
  }

  // 按当前状态、修订和操作者职责执行通过、驳回或撤回，并记录审批操作。
  async decide(access: OrganizationAccess, id: string, revision: number, action: 'APPROVE' | 'REJECT' | 'WITHDRAW',
    reason: string | null, requestId?: string) {
    const plan = await this.loadPlan(access, id, true);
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

  // 列出当前操作者有权处理的待接管计划。
  async transferCandidates(access: OrganizationAccess, { keyword, page = 1, pageSize = 20 }: PlanEmployeeOptionsDto) {
    const scope = await access.departments(transferPermission);
    if (scope?.size === 0) return { items: [], total: 0, page, pageSize };
    return pageEligible<Plan, ReturnType<PlanService['summary']>>(page, pageSize, (after) =>
      access.tx.query(`SELECT ${planFields} FROM training_plans
        WHERE owner_id <> ? AND status NOT IN ('CLOSED','CANCELLED') ${keyword ? 'AND LOCATE(?,name) > 0' : ''}
          ${after ? 'AND (name > ? OR (name = ? AND id > ?))' : ''}
        ORDER BY name,id LIMIT ?`,
      [access.actorId, ...(keyword ? [keyword] : []), ...(after ? [after.name, after.name, after.id] : []), transferBatchSize]),
    async (batch) => {
      const targets = await this.transferTargets(access, batch);
      const candidates = batch.filter(({ id }) => this.coversDepartments(scope, targets.get(id) ?? []));
      const grants = await this.readPermissionScopes(access, candidates.map(({ ownerId }) => ownerId),
        [manage, ...candidates.map(ownerOperation)]);
      return candidates.filter((plan) => !this.ownerEligible(grants, plan.ownerId, plan, targets.get(plan.id) ?? []))
        .map((plan) => this.summary(plan, ['TRANSFER_OWNER']));
    });
  }

  // 筛选覆盖相关部门且具备后续职责所需权限的负责人候选。
  async ownerOptions(access: OrganizationAccess, id: string, { keyword, page = 1, pageSize = 20 }: PlanEmployeeOptionsDto) {
    const scope = await access.departments(transferPermission);
    const plan = await this.loadPlan(access, id);
    const targets = await this.transferDepartments(access, plan);
    await this.requireTransfer(access, plan, scope, targets);
    const operation = ownerOperation(plan);
    const excluded = await this.approvalOwners(access, plan);
    excluded.add(plan.ownerId);
    return pageEligible<TransferCursor, { id: string; displayName: string }>(page, pageSize, (after) =>
      access.tx.query(`SELECT u.id,u.display_name AS name
        FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id AND r.status='ACTIVE'
        JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id
        WHERE ${usableAccount} AND u.id NOT IN (?) AND p.code IN (?,?)
          ${keyword ? `AND (LOCATE(?, u.display_name)>0 OR LOCATE(?, ${loginName})>0)` : ''}
          ${after ? 'AND (u.display_name > ? OR (u.display_name = ? AND u.id > ?))' : ''}
        GROUP BY u.id,u.display_name HAVING COUNT(DISTINCT p.code)=2 ORDER BY u.display_name,u.id LIMIT ?`,
      [[...excluded], manage, operation, ...(keyword ? [keyword, keyword] : []),
        ...(after ? [after.name, after.name, after.id] : []), transferBatchSize]),
    async (batch) => {
      const grants = await this.readPermissionScopes(access, batch.map(({ id }) => id), [manage, operation]);
      return batch.filter(({ id }) => this.ownerEligible(grants, id, plan, targets))
        .map(({ id, name }) => ({ id, displayName: name }));
    });
  }

  // 重新核对目标账号资格及当前修订，迁移负责人并记录接管原因。
  async transferOwner(access: OrganizationAccess, id: string, dto: TransferPlanOwnerDto, requestId: string) {
    const scope = await access.departments(transferPermission);
    // 与发布 Worker 按同一计划行串行化。只更新负责人和 revision，不触碰审批或作业事实。
    const plan = await this.loadPlan(access, id, true);
    const targets = await this.transferDepartments(access, plan);
    if (!this.coversDepartments(scope, targets)) forbidden();
    this.checkRevision(plan, dto.revision);
    await this.requireTransfer(access, plan, scope, targets);
    if (plan.status === 'PUBLISHING' && plan.revision >= 4294967294) conflict('须为已受理的下发保留计划修订数');
    if ((await this.approvalOwners(access, plan)).has(dto.newOwnerId)) {
      throw apiError(422, 'APPROVER_OWNER_CONFLICT', '本轮审核人或有效批准人不能成为负责人');
    }
    const grants = await this.readPermissionScopes(access, [dto.newOwnerId], [manage, ownerOperation(plan)]);
    if (dto.newOwnerId === plan.ownerId || !this.ownerEligible(grants, dto.newOwnerId, plan, targets)) {
      throw apiError(422, 'INVALID_NEW_OWNER', '新负责人须为有效账号，并具备覆盖全部目标的计划管理权限及当前状态所需的操作权限');
    }
    await access.tx.query('UPDATE training_plans SET owner_id=?,revision=? WHERE id=?', [dto.newOwnerId, this.nextRevision(plan), id]);
    await recordAudit(access, requestId, 'TRAINING_PLAN_TRANSFER_OWNER', 'TRAINING_PLAN', id,
      { previousOwnerId: plan.ownerId, newOwnerId: dto.newOwnerId, reason: dto.reason });
    const updated = await this.loadPlan(access, id);
    return this.detail(access, updated, dto.newOwnerId === access.actorId, await this.mayApproveRead(access, updated));
  }

  // 在允许的状态和作业条件下结束计划，写入取消原因及审计。
  async cancel(access: OrganizationAccess, id: string, dto: PlanReasonDto, requestId: string) {
    const scope = await access.departments(cancelPermission);
    // 与下发、重试及 Worker 一律先锁计划，再锁关联作业。
    const plan = await this.loadPlan(access, id, true);
    if (plan.ownerId !== access.actorId) notFound();
    await this.requirePlanScope(access, plan, await access.departments(manage));
    await this.requirePlanScope(access, plan, scope);
    this.checkRevision(plan, dto.revision);
    const jobs = await this.planPublishJobs(access, id, true);
    if (!this.mayCancel(plan, jobs)) conflict('当前计划或下发作业状态不允许取消');
    await access.tx.query(`UPDATE training_plans SET status='CANCELLED',revision=?,cancelled_from_status=?,cancellation_reason=? WHERE id=?`,
      [this.nextRevision(plan), plan.status, dto.reason, id]);
    await recordAudit(access, requestId, 'TRAINING_PLAN_CANCEL', 'TRAINING_PLAN', id,
      { previousStatus: plan.status, reason: dto.reason, jobId: jobs[0]?.id ?? null });
    return this.detail(access, await this.loadPlan(access, id), true, false);
  }

  // 按操作范围列出可替换导师的计划成员。
  async mentorAssignments(access: OrganizationAccess, query: MentorAssignmentListDto) {
    const scope = await access.departments(reassignMentorPermission);
    const filter = new ListFilter(query, ['p.name', 'e.display_name', 'e.employee_no']);
    filter.add(`p.status='ACTIVE' AND p.revision<=? AND UTC_TIMESTAMP(3)<p.review_until
      AND i.status='IN_PROGRESS' AND ${practiceExists}`, maxRevisionBeforeMentorReassignment);
    if (scope?.size === 0) return { items: [], total: 0, page: query.page ?? 1, pageSize: query.pageSize ?? 20 };
    if (scope) filter.add(`e.dept_id IN (${[...scope].map(() => '?').join(',')})`, ...scope);
    if (query.planId) filter.add('p.id=?', query.planId);
    return filter.page(access.tx, `m.id AS id,p.id AS planId,p.name AS planName,p.revision,e.display_name AS employeeName,
      d.name AS deptName,u.display_name AS mentorName,p.review_until AS reviewUntil`,
    `plan_members m JOIN training_plans p ON p.id=m.plan_id JOIN employees e ON e.id=m.employee_id
      JOIN departments d ON d.id=e.dept_id JOIN learning_instances i ON i.plan_member_id=m.id LEFT JOIN users u ON u.id=m.mentor_user_id`,
    'p.review_until,p.id,e.employee_no,m.id', query);
  }

  // 为单个成员查找符合当前部门范围的导师候选。
  async replacementMentors(access: OrganizationAccess, id: string, memberId: string, { keyword, page = 1, pageSize = 20 }: PlanEmployeeOptionsDto) {
    const scope = await access.departments(reassignMentorPermission);
    const plan = await this.loadPlan(access, id);
    const member = await this.requireMentorMember(access, plan, memberId, scope);
    return pageEligible<TransferCursor, { id: string; displayName: string }>(page, pageSize, (after) =>
      access.tx.query(`SELECT DISTINCT u.id,u.display_name AS name FROM users u
        JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id AND r.status='ACTIVE'
        JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id
        WHERE ${usableAccount} AND p.code=? AND NOT (u.id <=> ?) AND NOT (u.id <=> ?)
          ${keyword ? `AND (LOCATE(?,u.display_name)>0 OR LOCATE(?,${loginName})>0)` : ''}
          ${after ? 'AND (u.display_name > ? OR (u.display_name = ? AND u.id > ?))' : ''}
        ORDER BY u.display_name,u.id LIMIT ?`,
      [mentorPermission, member.userId, member.mentorUserId, ...(keyword ? [keyword, keyword] : []),
        ...(after ? [after.name, after.name, after.id] : []), transferBatchSize]), async (batch) => {
      const grants = await this.readPermissionScopes(access, batch.map(({ id }) => id), [mentorPermission]);
      return batch.filter(({ id }) => this.mentorCovers(grants, id, member.deptId)).map(({ id, name }) => ({ id, displayName: name }));
    });
  }

  // 更新指定成员的导师归属并记录审计，已有审核记录保留原审核人。
  async reassignMentor(access: OrganizationAccess, id: string, memberId: string, dto: ReassignMentorDto, requestId: string) {
    const scope = await access.departments(reassignMentorPermission);
    const plan = await this.loadPlan(access, id, true);
    // 与审核共用计划和实例的锁顺序，确保在锁内读取当前导师和结业状态。
    const member = await this.requireMentorMember(access, plan, memberId, scope, true);
    this.checkRevision(plan, dto.revision);
    const grants = await this.readPermissionScopes(access, [dto.mentorUserId], [mentorPermission]);
    if (dto.mentorUserId === member.userId || dto.mentorUserId === member.mentorUserId ||
        !this.mentorCovers(grants, dto.mentorUserId, member.deptId)) {
      throw apiError(422, 'INVALID_NEW_MENTOR', '新导师须为不同的有效账号，并具备该成员所在部门的实践审核权限');
    }
    const revision = this.nextRevision(plan);
    const changed = await access.tx.query(`UPDATE training_plans SET revision=? WHERE id=? AND UTC_TIMESTAMP(3)<review_until`, [revision, id]);
    if (!changed.affectedRows) throw apiError(409, 'REVIEW_WINDOW_CLOSED', '已达到导师审核截止时间');
    await access.tx.query('UPDATE plan_members SET mentor_user_id=? WHERE id=?', [dto.mentorUserId, memberId]);
    await recordAudit(access, requestId, 'TRAINING_PLAN_REASSIGN_MENTOR', 'PLAN_MEMBER', memberId,
      { planId: id, previousMentorId: member.mentorUserId, newMentorId: dto.mentorUserId, reason: dto.reason });
    return { id, memberId, revision, mentorUserId: dto.mentorUserId };
  }

  // 读取候选换导师的成员，并限制计划归属和操作范围。
  private async requireMentorMember(access: OrganizationAccess, plan: Plan, memberId: string, scope: Scope, lock = false) {
    const [relationship]: { deptId: string }[] = await access.tx.query(`SELECT e.dept_id AS deptId FROM plan_members m
      JOIN employees e ON e.id=m.employee_id WHERE m.id=? AND m.plan_id=?`, [memberId, plan.id]);
    if (!relationship) notFound();
    if (scope && !scope.has(relationship.deptId)) forbidden();
    if (plan.status !== 'ACTIVE') conflict('当前计划不能替换导师');
    // 替换后还要保留一次修订，供计划关闭归档。
    if (plan.revision > maxRevisionBeforeMentorReassignment) conflict('须为计划关闭保留修订数');
    if (lock) {
      await access.tx.query('SELECT id FROM learning_instances WHERE plan_member_id=? FOR UPDATE', [memberId]);
      await access.tx.query('SELECT id FROM plan_members WHERE id=? FOR UPDATE', [memberId]);
    }
    if (!plan.reviewUntil || plan.reviewUntil <= await this.now(access)) {
      throw apiError(409, 'REVIEW_WINDOW_CLOSED', '已达到导师审核截止时间');
    }
    const [member]: MentorMember[] = await access.tx.query(`SELECT e.dept_id AS deptId,e.user_id AS userId,m.mentor_user_id AS mentorUserId,
      i.status AS instanceStatus,${practiceExists} AS hasPractice FROM plan_members m JOIN employees e ON e.id=m.employee_id
      JOIN learning_instances i ON i.plan_member_id=m.id WHERE m.id=?`, [memberId]);
    if (!member || member.instanceStatus !== 'IN_PROGRESS' || !Number(member.hasPractice)) conflict('仅有实践任务的未结业成员可替换导师');
    return member;
  }

  // 判断候选导师的审核权限是否覆盖目标部门。
  private mentorCovers(grants: OwnerScopes, id: string, deptId: string) {
    const scope = grants.get(id)?.get(mentorPermission);
    return scope === null || scope?.has(deptId) === true;
  }

  private planPublishJobs(access: OrganizationAccess, id: string, lock = false) {
    return access.tx.query<Pick<JobRecord, 'id' | 'status' | 'expectedCount' | 'successCount' | 'failedCount'>[]>(
      `SELECT id,status,expected_count AS expectedCount,success_count AS successCount,failed_count AS failedCount
      FROM async_jobs WHERE type='PLAN_PUBLISH' AND plan_id=?${lock ? ' FOR UPDATE' : ''}`, [id]);
  }

  // 结合计划状态和已有下发作业，判断是否允许取消。
  private mayCancel(plan: Plan, jobs: { status: string }[]) {
    return plan.revision < 4294967295 && (plan.status === 'PUBLISH_FAILED' ? jobs.length === 1 && jobs[0].status === 'FAILED' :
      (plan.status === 'DRAFT' || plan.status === 'PENDING' || plan.status === 'APPROVED') && !jobs.length);
  }

  private async transferDepartments(access: OrganizationAccess, plan: Plan) {
    return (await this.transferTargets(access, [plan])).get(plan.id) ?? [];
  }

  // 批量计算计划接管涉及的目标部门，用于权限覆盖核对。
  private async transferTargets(access: OrganizationAccess, batch: Plan[]) {
    const frozen = batch.filter(({ status }) => status !== 'DRAFT').map(({ id }) => id);
    const explicit = batch.filter(({ status, config }) => status === 'DRAFT' && config.selection?.mode === 'EXPLICIT').map(({ id }) => id);
    const matching = batch.filter(({ status, config }) => status === 'DRAFT' && config.selection?.mode === 'ALL_MATCHING').map(({ id }) => id);
    type Target = { planId: string; deptId: string };
    const rows: Target[][] = await Promise.all([
      frozen.length ? access.tx.query(`SELECT DISTINCT m.plan_id AS planId, e.dept_id AS deptId FROM plan_members m
        JOIN employees e ON e.id=m.employee_id WHERE m.plan_id IN (?)`, [frozen]) : [],
      explicit.length ? access.tx.query(`SELECT DISTINCT training_plans.id AS planId, e.dept_id AS deptId FROM training_plans
        JOIN JSON_TABLE(training_plans.draft_config, '$.selection.ids[*]' COLUMNS (employee_id CHAR(36) PATH '$')) AS selected
        JOIN employees e ON e.id=CONVERT(selected.employee_id USING ascii) COLLATE ascii_bin
        WHERE training_plans.id IN (?)`, [explicit]) : [],
      matching.length ? access.tx.query(`SELECT DISTINCT training_plans.id AS planId, e.dept_id AS deptId
        FROM training_plans CROSS JOIN ${roster}
        WHERE training_plans.id IN (?) AND ${draftMatchingFilter}`, [matching]) : [],
    ]);
    const targets = new Map<string, string[]>();
    for (const { planId, deptId } of rows.flat()) {
      const departments = targets.get(planId);
      if (departments) departments.push(deptId);
      else targets.set(planId, [deptId]);
    }
    return targets;
  }

  private coversDepartments(scope: Scope, targets: string[]) {
    return scope === null || targets.length > 0 && targets.every((id) => scope.has(id));
  }

  // 集中读取候选账号的职责权限及部门覆盖。
  private async readPermissionScopes(access: OrganizationAccess, ids: string[], operations: string[]): Promise<OwnerScopes> {
    const result: OwnerScopes = new Map();
    if (!ids.length) return result;
    const grants: (Omit<CandidateScope, 'displayName'> & { code: string })[] = await access.tx.query(`
      SELECT u.id,p.code,s.scope_type AS scopeType,s.department_id AS departmentId
      FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id AND r.status='ACTIVE'
      JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id
      JOIN role_scopes s ON s.user_role_id=ur.id
      WHERE ${usableAccount} AND u.id IN (?) AND p.code IN (?)`,
    [[...new Set(ids)], [...new Set(operations)]]);
    const tree: Department[] = grants.some(({ scopeType }) => scopeType === 'DEPARTMENT_TREE') ? await access.tx.query(departmentSql) : [];
    const subtrees = new Map<string, Set<string>>();
    for (const { id, code, scopeType, departmentId } of grants) {
      const scopes = result.get(id) ?? new Map<string, Scope>();
      result.set(id, scopes);
      const current = scopes.get(code);
      if (current === null) continue;
      if (scopeType === 'ALL') {
        scopes.set(code, null);
      } else {
        const allowed = current ?? new Set<string>();
        scopes.set(code, allowed);
        if (!departmentId) continue;
        if (scopeType === 'DEPARTMENT') allowed.add(departmentId);
        else {
          const subtree = subtrees.get(departmentId) ?? descendants(tree, departmentId);
          subtrees.set(departmentId, subtree);
          for (const child of subtree) allowed.add(child);
        }
      }
    }
    return result;
  }

  // 结合计划状态、后续职责和目标部门判断候选是否能接管。
  private ownerEligible(grants: OwnerScopes, id: string, plan: Plan, targets: string[]) {
    const scopes = grants.get(id);
    const manageScope = scopes?.get(manage);
    const operationScope = scopes?.get(ownerOperation(plan));
    if (manageScope === undefined || operationScope === undefined) return false;
    if (targets.length) return this.coversDepartments(manageScope, targets) && this.coversDepartments(operationScope, targets);
    // 空草稿的接管授权要求全组织，负责人的管理权限和操作权限仍可来自相交部门。
    return manageScope === null ? operationScope === null || operationScope.size > 0 :
      [...manageScope].some((deptId) => operationScope === null || operationScope.has(deptId));
  }

  // 校验当前操作者可按授权范围接管该计划。
  private async requireTransfer(access: OrganizationAccess, plan: Plan, scope: Scope, targets: string[]) {
    if (plan.ownerId === access.actorId || !this.coversDepartments(scope, targets)) forbidden();
    if (terminalPlan(plan.status)) conflict('已关闭或取消的计划不能接管');
    const grants = await this.readPermissionScopes(access, [plan.ownerId], [manage, ownerOperation(plan)]);
    if (this.ownerEligible(grants, plan.ownerId, plan, targets)) {
      throw apiError(409, 'OWNER_STILL_ELIGIBLE', '原负责人仍具备完整管理权限');
    }
  }

  private async canTransfer(access: OrganizationAccess, plan: Plan) {
    if (plan.ownerId === access.actorId || terminalPlan(plan.status)) return false;
    try {
      const scope = await access.departments(transferPermission);
      const targets = await this.transferDepartments(access, plan);
      if (!this.coversDepartments(scope, targets)) return false;
      const grants = await this.readPermissionScopes(access, [plan.ownerId], [manage, ownerOperation(plan)]);
      return !this.ownerEligible(grants, plan.ownerId, plan, targets);
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 403) return false;
      throw error;
    }
  }

  private async approvalOwners(access: OrganizationAccess, plan: Plan) {
    const ids = new Set<string>();
    if (!['PENDING', 'APPROVED'].includes(plan.status)) return ids;
    if (plan.approverId) ids.add(plan.approverId);
    const rows: { actorId: string }[] = await access.tx.query(`SELECT actor_id AS actorId FROM plan_approvals
      WHERE plan_id=? AND submission_revision=? AND action='APPROVE'`, [plan.id, plan.submittedRevision]);
    for (const { actorId } of rows) ids.add(actorId);
    return ids;
  }

  // 将审批身份、时间和状态条件用于待审或历史查询。
  private approvalFilter(access: OrganizationAccess, query: PlanApprovalListDto, scope: Scope, asOf: Date) {
    const filter = new ListFilter({}, []);
    if (query.group === 'HISTORY') {
      filter.add(`EXISTS (SELECT 1 FROM plan_approvals a WHERE a.plan_id = training_plans.id
        AND a.actor_id = ? AND a.action IN ('APPROVE','REJECT'))`, access.actorId);
      filter.add(`(${draftScopeSql} OR approver_id = ?)`, access.actorId);
      if (query.keyword) {
        // 驳回或撤回后，按审核人可见的历史快照搜索，防止暴露新草稿名称。
        filter.add(`((NOT ${draftScopeSql} AND LOCATE(?,name)>0) OR (${draftScopeSql} AND LOCATE(?,(
          SELECT JSON_UNQUOTE(JSON_EXTRACT(l.safe_detail,'$.name')) COLLATE utf8mb4_0900_ai_ci FROM plan_approvals a JOIN audit_logs l
            ON l.resource_id=a.id AND l.resource_type='PLAN_APPROVAL'
          WHERE a.plan_id=training_plans.id AND a.actor_id=? AND a.action IN ('APPROVE','REJECT')
          ORDER BY a.submission_revision DESC,a.id DESC LIMIT 1))>0))`, query.keyword, query.keyword, access.actorId);
      }
    } else {
      filter.add("status = 'PENDING' AND revision<4294967295 AND approver_id = ? AND owner_id <> ? AND ? < due_at", access.actorId, access.actorId, asOf);
      if (query.keyword) filter.add('LOCATE(?,name) > 0', query.keyword);
      filter.add(`EXISTS (SELECT 1 FROM plan_approvals a WHERE a.plan_id=training_plans.id
        AND a.submission_revision=training_plans.submitted_revision AND a.action='SUBMIT' AND a.actor_id<>?)`, access.actorId);
    }
    if (query.planId) filter.add('id = ?', query.planId);
    this.addMemberScopeFilter(filter, scope, query.deptId);
    return filter;
  }

  private addMemberScopeFilter(filter: ListFilter, scope: Scope, deptId?: string) {
    if (scope?.size === 0) { filter.add('1=0'); return; }
    if (deptId) filter.add(`EXISTS (SELECT 1 FROM plan_members m JOIN employees e ON e.id=m.employee_id
      WHERE m.plan_id=training_plans.id AND e.dept_id=?)`, deptId);
    else filter.add('EXISTS (SELECT 1 FROM plan_members m WHERE m.plan_id=training_plans.id)');
    if (scope) filter.add(`NOT EXISTS (SELECT 1 FROM plan_members m JOIN employees e ON e.id=m.employee_id
      WHERE m.plan_id=training_plans.id AND e.dept_id NOT IN (${[...scope].map(() => '?').join(',')}))`, ...scope);
  }

  // 复用审批列表的权限及状态条件统计待办。
  pendingApprovalCount(access: OrganizationAccess, query: PlanApprovalListDto, scope: Scope, asOf: Date) {
    return this.approvalFilter(access, { ...query, group: 'PENDING' }, scope, asOf).count(access.tx, 'training_plans');
  }

  // 查询当前操作者可见的待审批或历史审批计划。
  async approvals(access: OrganizationAccess, query: PlanApprovalListDto) {
    const scope = await access.departments(approve);
    const now = await this.now(access);
    const filter = this.approvalFilter(access, query, scope, now);
    const page = await filter.page<Plan>(access.tx, planFields, 'training_plans', 'due_at, name', query);
    const draftIds = page.items.filter(usesDraftScope).map((plan) => plan.id);
    const history = draftIds.length ? await this.approvalSnapshots(access, draftIds) : new Map();
    return { ...page, items: page.items.map((plan) => usesDraftScope(plan)
      ? history.get(plan.id) : this.summary(plan, this.approvalCommands(access, plan, now))).filter(Boolean) };
  }

  // 构造当前有权关闭且已达到关闭条件的计划筛选。
  pendingClosureFilter(access: OrganizationAccess, query: { planId?: string; deptId?: string }, manageScope: Scope, closeScope: Scope, asOf: Date) {
    const filter = new ListFilter({}, []);
    const scope = manageScope && closeScope ? new Set([...manageScope].filter((id) => closeScope.has(id))) : manageScope ?? closeScope;
    this.addMemberScopeFilter(filter, scope, query.deptId);
    if (query.planId) filter.add('id=?', query.planId);
    filter.add(`owner_id=? AND status='ACTIVE' AND revision<4294967295
      AND NOT EXISTS (SELECT 1 FROM plan_members m LEFT JOIN learning_instances i ON i.plan_member_id=m.id
        WHERE m.plan_id=training_plans.id AND (i.id IS NULL OR (review_until>? AND i.status<>'COMPLETED')))`, access.actorId, asOf);
    return filter;
  }

  // 按角色和范围读取冻结成员，同时拼接进度与结业结果。
  async members(access: OrganizationAccess, id: string, query: PlanMembersDto) {
    const plan = await this.loadPlan(access, id);
    if (plan.ownerId === access.actorId) {
      const scope = await access.departments(manage);
      await this.requirePlanScope(access, plan, scope);
      // 撤回后草稿可重新选人，取消后读取原冻结名单仍须单独检查原成员。
      if (plan.cancelledFromStatus === 'DRAFT') await this.requireFrozenScope(access, plan.id, scope);
    } else {
      await this.requireApprovalRead(access, plan);
    }
    const { page = 1, pageSize = 20 } = query;
    if (plan.status === 'DRAFT') return { items: [], total: 0, page, pageSize };
    const filter = new ListFilter(query, ['e.display_name', 'e.employee_no']);
    filter.add('m.plan_id = ?', id);
    if (query.deptId) filter.add('m.dept_snapshot_id = ?', query.deptId);
    if (query.outcome) filter.add('r.outcome = ?', query.outcome);
    // 撤回后模板可能已经换过，旧名单只展示真实下发生成的任务进度。
    const [tasks] = plan.cancelledFromStatus === 'DRAFT' ? [{ total: 0 }] : await access.tx.query(`
      SELECT COUNT(*) AS total FROM template_stages s JOIN template_tasks k ON k.stage_id = s.id WHERE s.template_version_id = ?`,
    [plan.templateVersionId]);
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

  // 受理发布时先持久化作业与计划状态，由 Worker 扫描已提交的作业进行派发。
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
    if (plan.status === 'CANCELLED') conflict('已取消的计划无法下发');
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
      await access.requirePermission('resource:read');
      const members = await this.verifyPreview(access, plan, previewId, plan.config.selection);
      templateVersionId = await this.privateDefinition(access, plan, plan.config.courseVersionIds);
      await access.tx.query(`INSERT INTO plan_members
        (id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot,position_snapshot_name) VALUES ?`,
      [members.map((member) => [randomUUID(), id, member.id, member.deptId, member.deptName, member.positionId, member.positionName])]);
      count = members.length;
    } else {
      const frozen: { id: string; mentorId: string | null }[] = await access.tx.query(
        'SELECT employee_id AS id,mentor_user_id AS mentorId FROM plan_members WHERE plan_id = ? ORDER BY employee_id', [id]);
      validate(frozen.length, '冻结成员名单缺失');
      // 已审批计划使用冻结事实，发布权限与接管资格只核对计划管理和阶段下发范围。
      const members = await this.loadCurrentMembers(access, plan, { mode: 'EXPLICIT', ids: frozen.map(({ id: employeeId }) => employeeId) });
      if (members.length !== frozen.length) throw apiError(409, 'SELECTION_CHANGED', '部分员工已停用或未绑定可用账号，请重新选择', 40903);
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

  // 为发布作业入口取得读取权限和可见数据范围。
  requireJobAccess(access: OrganizationAccess) {
    return access.sharedDepartments(manage, jobReadPermission);
  }

  // 通过计划职责和范围约束查询下发作业列表。
  async jobs(access: OrganizationAccess, { page = 1, pageSize = 20, planId, status }: PublishJobsDto) {
    const scope = await this.requireJobAccess(access);
    if (scope?.size === 0) return { items: [], total: 0, page, pageSize };
    const from = `FROM async_jobs j JOIN training_plans p ON p.id=j.plan_id
      WHERE j.type='PLAN_PUBLISH' AND p.owner_id=?${planId ? ' AND p.id=?' : ''}${status ? ' AND j.status=?' : ''}
      ${scope ? `AND NOT EXISTS (SELECT 1 FROM plan_members m JOIN employees e ON e.id=m.employee_id
        WHERE m.plan_id=p.id AND e.dept_id NOT IN (?))` : ''}`;
    const args = [access.actorId, ...(planId ? [planId] : []), ...(status ? [status] : []), ...(scope ? [[...scope]] : [])];
    const fields = jobFields.split(',').map((field) => 'j.' + field.trim()).join(',');
    type ListJob = JobRecord & { planName: string; mode: PlanMode; planStatus: Plan['status']; revision: number; dueAt: Date | null };
    const [[{ total }], rows, now]: [[{ total: number }], ListJob[], Date] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total ${from}`, args),
      access.tx.query(`SELECT ${fields},p.name AS planName,p.mode,p.status AS planStatus,p.revision,p.due_at AS dueAt
        ${from} ORDER BY j.created_at DESC,j.id LIMIT ? OFFSET ?`, [...args, pageSize, (page - 1) * pageSize]),
      this.now(access),
    ]);
    const retryCandidates = rows.filter((row) => this.canRetryJob(row, { ...row, status: row.planStatus }, now));
    const retryScopes = new Map<PlanMode, Scope | undefined>();
    for (const mode of new Set(retryCandidates.map((row) => row.mode))) {
      retryScopes.set(mode, await this.retryScope(access, mode));
    }
    const scopedPlans = new Map(retryCandidates.filter(({ mode }) => retryScopes.get(mode) instanceof Set)
      .map(({ planId: id, mode }) => [id, retryScopes.get(mode)]));
    const scopedIds = [...scopedPlans.keys()];
    const targets: { planId: string; deptId: string }[] = scopedIds.length ? await access.tx.query(`
      SELECT DISTINCT m.plan_id AS planId,e.dept_id AS deptId FROM plan_members m
      JOIN employees e ON e.id=m.employee_id WHERE m.plan_id IN (?)`, [scopedIds]) : [];
    const blocked = new Set<string>();
    for (const { planId: id, deptId } of targets) {
      if (!scopedPlans.get(id)?.has(deptId)) blocked.add(id);
    }
    const candidates = new Set(retryCandidates.map(({ id }) => id));
    const items = rows.map(({ mode, planStatus: _planStatus, revision: _revision, dueAt: _dueAt, ...job }) =>
      this.jobView(job, candidates.has(job.id) && retryScopes.get(mode) !== undefined && !blocked.has(job.planId)));
    return { items, total: Number(total), page, pageSize };
  }

  // 读取有权查看的作业成员检查点，可按执行结果筛选。
  async jobItems(access: OrganizationAccess, id: string, { status, page, pageSize }: PublishJobItemsDto) {
    await this.requireOwnedJob(access, id);
    const filter = new ListFilter({}, []);
    filter.add('job_id=?', id);
    if (status) filter.add('status=?', status);
    return filter.page(access.tx, 'id,item_key AS itemKey,status,error_code AS errorCode,updated_at AS updatedAt',
      'job_items', 'updated_at DESC', { page, pageSize });
  }

  // 读取作业所属计划并执行计划与作业的范围检查。
  private async requireOwnedJob(access: OrganizationAccess, id: string) {
    const job = await this.findJob(access, id);
    const plan = await this.loadPlan(access, job.planId);
    if (plan.ownerId !== access.actorId) notFound();
    await this.requireFrozenScope(access, plan.id, await this.requireJobAccess(access));
    return { job, plan };
  }

  // 读取最新执行轮次、进度及允许的重试操作。
  async job(access: OrganizationAccess, id: string) {
    const { job, plan } = await this.requireOwnedJob(access, id);
    let mayRetry = false;
    if (this.canRetryJob(job, plan, await this.now(access))) {
      const scope = await this.retryScope(access, plan.mode);
      try {
        if (scope !== undefined) {
          await this.requireFrozenScope(access, plan.id, scope);
          mayRetry = true;
        }
      } catch (error) {
        if (!(error instanceof HttpException) || error.getStatus() !== 403) throw error;
      }
    }
    return this.jobView({ ...job, planName: plan.name }, mayRetry);
  }

  private jobView(job: JobRecord & { planName: string }, mayRetry: boolean) {
    return { ...job, retryable: mayRetry, allowedCommands: mayRetry ? ['RETRY'] : [] };
  }

  // 根据失败原因、计划状态、修订和截止时间计算重试资格。
  private canRetryJob(job: JobRecord, plan: Pick<Plan, 'status' | 'revision' | 'dueAt'>, now: Date) {
    return plan.status === 'PUBLISH_FAILED' && this.isRecoverable(job) && job.attempt < 4294967295 && plan.revision <= 4294967293
      && Boolean(process.env.ELTD_REDIS_URL?.trim() && plan.dueAt && plan.dueAt > now);
  }

  // 根据培训模式取得重试涉及的业务权限范围。
  private async retryScope(access: OrganizationAccess, mode: PlanMode) {
    try {
      return await access.departments(mode === 'QUICK' ? directPublishPermission : publishPermission);
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() !== 403) throw error;
      return undefined;
    }
  }

  // 重试只开启新的执行轮次，保留原作业 ID 与已提交的成员检查点。
  async retry(access: OrganizationAccess, id: string, expectedAttempt: number, key: string, requestId: string) {
    const peek = await this.findJob(access, id);
    const plan = await this.loadPlan(access, peek.planId, true);
    if (plan.ownerId !== access.actorId) notFound();
    await this.requireFrozenScope(access, plan.id, await access.departments(manage));
    await this.requireFrozenScope(access, plan.id, await access.departments(plan.mode === 'QUICK' ? directPublishPermission : publishPermission));
    const job = await this.findJob(access, id, true);
    const payload = this.digest({ expectedAttempt });
    const existing = await this.idempotency(access, 'RETRY_PUBLISH', id, key, payload);
    if (existing) return { replay: true, result: { id, attempt: job.attempt, status: job.status } };
    if (plan.status === 'CANCELLED') conflict('已取消的计划无法重试下发');
    this.requirePublishDeadline(plan, await this.now(access), id);
    if (job.attempt !== expectedAttempt || !this.isRecoverable(job) || plan.status !== 'PUBLISH_FAILED') conflict('作业不可重试或执行批次已变更');
    if (job.attempt >= 4294967295 || plan.revision > 4294967293) conflict('作业或计划修订数已达到上限');
    if (!process.env.ELTD_REDIS_URL?.trim()) throw apiError(503, 'SERVICE_UNAVAILABLE', '培训下发队列尚未配置');
    const changed = await access.tx.query(`UPDATE training_plans SET status = 'PUBLISHING', revision = revision + 1
      WHERE id = ? AND UTC_TIMESTAMP(3) < due_at`, [plan.id]);
    if (!changed.affectedRows) this.requirePublishDeadline(plan, await this.now(access), id);
    if (!changed.affectedRows) conflict('计划状态已变更');
    await access.tx.query(`UPDATE async_jobs SET status = 'RETRY_PENDING',attempt = attempt + 1,last_error_code = NULL,dispatch_failures = 0,
      started_at = NULL,finished_at = NULL,next_dispatch_at = UTC_TIMESTAMP(3) WHERE id = ?`, [id]);
    await this.recordIdempotency(access, 'RETRY_PUBLISH', id, key, payload, id);
    await recordAudit(access, requestId, 'RETRY_PUBLISH', 'JOB', id, { planId: plan.id, attempt: job.attempt + 1 });
    return { replay: false, result: { id, attempt: job.attempt + 1, status: 'RETRY_PENDING' } };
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

  // 按账号、业务命令和资源查找已有回执，同时校验请求内容是否一致。
  private async idempotency(access: OrganizationAccess, command: string, id: string, key: string, payload: Buffer) {
    validate(typeof key === 'string' && /^[!-~]{1,128}$/.test(key), '请提供有效的 Idempotency-Key');
    const [row]: { payloadHash: Buffer; responseRef: string }[] = await access.tx.query(`SELECT payload_hash AS payloadHash,response_ref AS responseRef
      FROM idempotency_records WHERE actor_id = ? AND command = ? AND resource_key = ? AND idempotency_key = ?`,
    [access.actorId, command, id, key]);
    if (row && !row.payloadHash.equals(payload)) throw apiError(409, 'IDEMPOTENCY_KEY_REUSED', '幂等标识已用于其他请求内容');
    return row?.responseRef;
  }

  // 在业务写事务内保存幂等记录，关联原作业 ID。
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
    // 未分类的处理失败需要先排查，普通重试只接收已明确可恢复的失败原因。
    return job.status === 'FAILED' && ['TRANSIENT_DEPENDENCY_FAILURE','DISPATCH_EXHAUSTED'].includes(job.failureReason ?? '');
  }

  // 统一检查下发及重试的培训截止条件。
  private requirePublishDeadline(plan: Plan, now: Date, jobId?: string) {
    if (plan.dueAt && now >= plan.dueAt) {
      const error = apiError(409, 'PUBLISH_DEADLINE_EXCEEDED', '培训已到截止时间，不能下发或重试');
      throw new HttpException({ ...error.getResponse() as object, data: { reason: 'PUBLISH_DEADLINE_EXCEEDED', dueAt: plan.dueAt, jobId } }, 409);
    }
  }

  // 从快速培训选定的课程版本生成计划私有的阅读任务定义。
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

  private matchingRoster(plan: Plan, selection: Extract<PlanSelection, { mode: 'ALL_MATCHING' }>) {
    const scope = plan.config.selectionDeptIds === null ? null : new Set(plan.config.selectionDeptIds ?? []);
    return rosterFilter(selection.filter, scope, selection.excludedIds);
  }

  // 按当前组织和权限解析选择条件，生成待冻结成员信息。
  private async currentMembers(access: OrganizationAccess, plan: Plan, selection: PlanSelection) {
    const scope = await access.sharedDepartments(manage, 'employee:read');
    const members = await this.loadCurrentMembers(access, plan, selection);
    // 冻结前复验当前选人权限，不静默从已确认名单删掉越出范围的员工。
    if (scope && members.some(({ deptId }) => !scope.has(deptId))) forbidden();
    return members;
  }

  private loadCurrentMembers(access: OrganizationAccess, plan: Plan, selection: PlanSelection) {
    const { where, values } = selection.mode === 'EXPLICIT'
      ? { where: "WHERE e.id IN (?) AND e.status = 'ACTIVE'", values: [selection.ids] }
      : this.matchingRoster(plan, selection);
    return access.tx.query<FrozenMember[]>(`SELECT ${rosterFields}, d.name AS deptName,pos.name AS positionName FROM ${roster}
      JOIN departments d ON d.id=e.dept_id JOIN positions pos ON pos.id=e.position_id ${where} ORDER BY e.id LIMIT 1001`, values);
  }

  // 预览绑定草稿修订号。提交时按当前部门范围重算名单，检查摘要是否仍一致。
  private async verifyPreview(access: OrganizationAccess, plan: Plan, previewId: string, selection: PlanSelection) {
    const [preview]: { selectionHash: Buffer; memberHash: Buffer; memberCount: number; expiresAt: Date }[] = await access.tx.query(`
      SELECT selection_hash AS selectionHash, member_hash AS memberHash, member_count AS memberCount, expires_at AS expiresAt
      FROM employee_selection_previews WHERE id = ? AND actor_id = ? AND plan_id = ? AND plan_revision = ?`,
    [previewId, access.actorId, plan.id, plan.revision]);
    if (!preview || preview.expiresAt <= await this.now(access)) {
      throw apiError(409, 'PREVIEW_EXPIRED', '名单预览已失效，请重新预览');
    }
    const members = await this.currentMembers(access, plan, selection);
    if (preview.memberCount !== members.length || !preview.selectionHash.equals(this.digest(canonicalSelection(selection)))
      || !preview.memberHash.equals(this.memberDigest(members))) {
      throw apiError(409, 'SELECTION_CHANGED', '员工名单已变化，请重新预览', 40903);
    }
    return members;
  }

  // 对决定名单及快照一致性的字段生成摘要。
  private memberDigest(members: FrozenMember[]) {
    // 岗位名称只在冻结时保存，不改变既有预览的人员和岗位 ID 摘要。
    return this.digest(members.map(({ positionName: _positionName, ...member }) => member));
  }

  // 校验指定角色账号的当前权限仍覆盖冻结成员。
  private async requireAssignee(access: OrganizationAccess, userId: string, permission: string, members: FrozenMember[]) {
    const [user] = await access.tx.query(`SELECT u.id FROM users u WHERE u.id = ? AND ${usableAccount}`, [userId]);
    validate(user, '审批人或导师账号已不可用');
    const scope = await new OrganizationAccess(access.tx, userId).departments(permission);
    if (scope && members.some(({ deptId }) => !scope.has(deptId))) forbidden();
  }

  private async now(access: OrganizationAccess): Promise<Date> {
    const [clock] = await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now');
    return clock.now;
  }

  // 要求调用时仍处于培训截止之前。
  private requireBeforeDue(plan: Plan, now: Date) {
    if (!plan.dueAt || plan.dueAt <= now) throw apiError(409, 'REVIEW_WINDOW_CLOSED', '已达到培训截止时间，无法提交或审批');
  }

  private nextRevision(plan: Plan) {
    if (plan.revision >= 4294967295) conflict('计划修订数已达到上限');
    return plan.revision + 1;
  }

  // 保存审批动作、版本和操作轨迹，供审批历史查询。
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

  // 取得当前负责人有权处理的计划并核对数据范围。
  private async ownedPlan(access: OrganizationAccess, id: string, scope: Scope): Promise<Plan> {
    const plan = await this.loadPlan(access, id);
    if (plan.ownerId !== access.actorId) notFound();
    if (plan.status !== 'DRAFT') conflict('只有草稿可执行该操作');
    await this.requirePlanScope(access, plan, scope);
    return plan;
  }

  // 根据计划是否已冻结使用适合当前状态的范围校验。
  private async requirePlanScope(access: OrganizationAccess, plan: Plan, scope: Scope) {
    if (!usesDraftScope(plan)) {
      await this.requireFrozenScope(access, plan.id, scope);
    } else if (plan.config.selection?.mode === 'EXPLICIT') {
      await this.requireSelectionScope(access, plan.config.selection.ids, scope);
    } else if (plan.config.selection && scope) {
      if ((await this.draftDepartments(access, plan))?.some((deptId) => !scope.has(deptId))) forbidden();
    }
  }

  private async draftDepartments(access: OrganizationAccess, plan: Plan) {
    const selection = plan.config.selection;
    if (!selection) return undefined;
    const { where, values } = selection.mode === 'EXPLICIT' ? { where: 'WHERE e.id IN (?)', values: [selection.ids] }
      : this.matchingRoster(plan, selection);
    const rows: { deptId: string }[] = await access.tx.query(`SELECT DISTINCT e.dept_id AS deptId
      FROM ${selection.mode === 'EXPLICIT' ? 'employees e' : roster} ${where}`, values);
    return rows.map(({ deptId }) => deptId);
  }

  // 验证冻结计划的成员部门均被当前授权覆盖。
  private async requireFrozenScope(access: OrganizationAccess, id: string, scope: Scope) {
    const rows: { deptId: string }[] = await access.tx.query(`SELECT e.dept_id AS deptId FROM plan_members m
      JOIN employees e ON e.id = m.employee_id WHERE m.plan_id = ?`, [id]);
    if (scope && rows.some(({ deptId }) => !scope.has(deptId))) forbidden();
    return rows.length;
  }

  // 检查当前账号是否有资格查看指定计划的审批内容。
  private async requireApprovalRead(access: OrganizationAccess, plan: Plan) {
    if (usesDraftScope(plan) || plan.approverId !== access.actorId) {
      notFound();
    }
    const scope = await access.departments(approve);
    if (!await this.requireFrozenScope(access, plan.id, scope)) notFound();
  }

  // 计算当前审批账号对指定计划的可读性。
  private async mayApproveRead(access: OrganizationAccess, plan: Plan) {
    try {
      await this.requireApprovalRead(access, plan);
      return true;
    } catch (error) {
      if (error instanceof HttpException && [403, 404].includes(error.getStatus())) return false;
      throw error;
    }
  }

  // 检查显式成员 ID 的部门覆盖范围。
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

  // 比较请求修订与数据库修订，拒绝基于旧状态的写入。
  private checkRevision(plan: Plan, revision: number) {
    if (plan.revision !== revision) throw apiError(409, 'VERSION_CONFLICT', '计划草稿已更新，请重新加载', 40901);
  }

  // 根据计划状态给负责人返回可显示的操作。
  private ownerCommands(plan: Plan) {
    if (plan.status === 'DRAFT') return plan.mode === 'PHASED' ? ['EDIT', 'SUBMIT'] : ['EDIT'];
    return ['PENDING', 'APPROVED'].includes(plan.status) ? ['WITHDRAW'] : [];
  }

  // 根据审批人身份、状态和时间计算允许的审批操作。
  private approvalCommands(access: OrganizationAccess, plan: Plan, now: Date) {
    return plan.status === 'PENDING' && plan.revision < 4294967295 && plan.dueAt && plan.dueAt > now && plan.approverId === access.actorId
      && plan.ownerId !== access.actorId ? ['APPROVE', 'REJECT'] : [];
  }

  private summary({ id, name, mode, status, revision, ownerId, startAt, dueAt, reviewUntil }: Plan, allowedCommands: string[]) {
    return { id, name, mode, status, revision, ownerId, startAt, dueAt, reviewUntil, allowedCommands };
  }

  // 按当前调用者的范围计算可返回的成员数量。
  private async visibleMemberCount(access: OrganizationAccess, plan: Plan) {
    if (plan.status === 'DRAFT') return 0;
    if (plan.cancelledFromStatus !== 'DRAFT') return this.requireFrozenScope(access, plan.id, null);
    try {
      return await this.requireFrozenScope(access, plan.id, await access.departments(manage));
    } catch (error) {
      // 仍可读取消详情，但无历史名单范围时不暴露成员数量。
      if (error instanceof HttpException && error.getStatus() === 403) return 0;
      throw error;
    }
  }

  // 组装草稿、审批、冻结定义和发布进度，限制返回字段与操作入口。
  private async detail(access: OrganizationAccess, plan: Plan, owner: boolean, approver: boolean) {
    const { name, revision, startAt, dueAt, createdBy, templateVersionId, approverId, mentorId, activatedAt, closedAt } = plan;
    const base = { name, revision, startAt, dueAt, selection: plan.config.selection };
    const draft = plan.mode === 'QUICK' ? { ...base, courseVersionIds: plan.config.courseVersionIds } :
      { ...base, templateVersionId, approverId, mentorId, reviewGraceDays: plan.config.reviewGraceDays };
    const approvals: { actorId: string; submissionRevision: number; action: ApprovalAction }[] =
      await access.tx.query(`SELECT id,actor_id AS actorId,submission_revision AS submissionRevision,action,reason,created_at AS createdAt
      FROM plan_approvals WHERE plan_id = ? ORDER BY submission_revision, created_at, FIELD(action,'SUBMIT','APPROVE','REJECT','WITHDRAW'), id`, [plan.id]);
    const memberCount = await this.visibleMemberCount(access, plan);
    // 与下发使用同一冻结版本，不以已生成任务数或当前可用课程数作为预计量。
    let expectedTaskCount: number | null = null;
    if (memberCount && templateVersionId) {
      const [{ taskCount }] = await access.tx.query(`SELECT COUNT(*) AS taskCount FROM template_tasks k
        JOIN template_stages s ON s.id=k.stage_id WHERE s.template_version_id=?`, [templateVersionId]);
      expectedTaskCount = memberCount * Number(taskCount);
    }
    const submittedBy = plan.status === 'PENDING' ? approvals.find(({ action, submissionRevision }) =>
      action === 'SUBMIT' && submissionRevision === plan.submittedRevision)?.actorId : undefined;
    const allowed = owner ? this.ownerCommands(plan) : approver && submittedBy && submittedBy !== access.actorId
      ? this.approvalCommands(access, plan, await this.now(access)) : [];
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
    const jobs = await this.planPublishJobs(access, plan.id);
    const job = jobs[0];
    const progress = job ? { status: job.status, expectedCount: job.expectedCount, successCount: job.successCount, failedCount: job.failedCount } : null;
    // 审批人与负责人可在授权计划内查看快照和下发摘要，任务中心仍独立鉴权。
    const frozenTasks: { stageTitle: string; title: string; type: string; courseTitle: string | null; courseVersionNo: number | null }[] =
      (owner || approver) && plan.status !== 'DRAFT' && memberCount && templateVersionId
        ? await access.tx.query(`SELECT s.title AS stageTitle,k.title,k.type,cv.title AS courseTitle,cv.version_no AS courseVersionNo
          FROM template_stages s JOIN template_tasks k ON k.stage_id=s.id LEFT JOIN course_versions cv ON cv.id=k.course_version_id
          WHERE s.template_version_id=? ORDER BY s.sort_order,k.sort_order`, [templateVersionId]) : [];
    if (owner && this.mayCancel(plan, jobs)) {
      try {
        await this.requirePlanScope(access, plan, await access.departments(cancelPermission));
        allowed.push('CANCEL');
      } catch (error) {
        if (!(error instanceof HttpException) || error.getStatus() !== 403) throw error;
      }
    }
    if (owner && plan.status === 'ACTIVE') {
      const [management, closing] = await Promise.all([access.departmentScope(manage), access.departmentScope(closePermission)]);
      if (management !== undefined && closing !== undefined && (await this.pendingClosureFilter(access, { planId: plan.id },
        management, closing, await this.now(access)).count(access.tx, 'training_plans'))) {
        allowed.push('CLOSE');
      }
    }
    return { ...this.summary(plan, allowed), createdBy, templateVersionId: plan.status === 'DRAFT' && !owner ? null : templateVersionId,
      approverId: plan.status === 'DRAFT' && !owner ? null : approverId, mentorId: plan.status === 'DRAFT' && !owner ? null : mentorId,
      activatedAt, closedAt, draft: plan.status === 'DRAFT' && owner ? draft : null, memberCount, expectedTaskCount, approvals,
      jobId: owner ? job?.id ?? null : null, publishProgress: owner || approver ? progress : null,
      frozenTasks, cancellationReason: plan.cancellationReason };
  }
}
