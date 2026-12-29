// 负责员工学习流转、实践证据、导师审核和关闭归档。用数据库时间判断操作窗口，并在事务中维护修订、进度和审计。
import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { apiError } from '../auth/auth.errors';
import { recordAudit } from '../common/audit';
import { conflict, forbidden, ListFilter, notFound, OrganizationAccess, validate } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import { approvePermission, closePermission, PlanService } from '../training/plan.service';
import { LearningPlanListDto, PracticeReviewDto, PracticeSubmissionDto, ReviewListDto, ReviewPlanOptionsDto, TaskRevisionDto,
  WorkbenchFiltersDto, WorkbenchPageDto } from './learning.dto';

const reviewPermission = 'practice:review';
const planManagePermission = 'training:plan:create';
type Scope = Set<string> | null | undefined;
type Plan = { id: string; name: string; status: 'ACTIVE' | 'CLOSED'; startAt: Date; dueAt: Date; reviewUntil: Date;
  completedCount: number; totalCount: number; outcome: 'GRADUATED' | 'NOT_GRADUATED' | null };
type Task = { id: string; instanceId: string; planId: string; employeeId: string; userId: string | null; deptId: string;
  employeeName: string; mentorId: string | null; planStatus: Plan['status']; outcome: Plan['outcome']; startAt: Date; dueAt: Date; reviewUntil: Date;
  status: 'LOCKED' | 'READY' | 'IN_PROGRESS' | 'SUBMITTED' | 'REWORK' | 'DONE'; revision: number; stageOrder: number;
  type: 'READ' | 'PRACTICE'; title: string; courseVersionId: string | null; instructions: string | null;
  acceptanceCriteria: string | null; completedCount: number; totalCount: number };
type Submission = { id: string; taskId: string; attemptNo: number; content: string; attachmentId: string | null;
  submittedAt: Date; reviewId: string | null; reviewerId: string | null; decision: 'APPROVE' | 'RETURN' | null;
  reason: string | null; reviewedAt: Date | null };
const memberJoins = `JOIN plan_members m ON m.id=i.plan_member_id
  JOIN training_plans p ON p.id=m.plan_id JOIN employees e ON e.id=m.employee_id
  LEFT JOIN training_results r ON r.instance_id=i.id`;
const joins = `learning_instances i ${memberJoins}`;
const tasks = `learning_tasks t JOIN template_tasks k ON k.id=t.template_task_id JOIN learning_instances i ON i.id=t.instance_id ${memberJoins}`;
const planFields = `p.id,p.name,p.status,p.start_at AS startAt,p.due_at AS dueAt,p.review_until AS reviewUntil,
  i.completed_count AS completedCount,i.total_count AS totalCount,r.outcome`;
const taskFields = `t.id,t.instance_id AS instanceId,p.id AS planId,p.status AS planStatus,
  e.id AS employeeId,e.user_id AS userId,e.dept_id AS deptId,e.display_name AS employeeName,m.mentor_user_id AS mentorId,
  p.start_at AS startAt,p.due_at AS dueAt,p.review_until AS reviewUntil,r.outcome,
  t.status,t.revision,t.stage_order AS stageOrder,k.type,k.title,k.course_version_id AS courseVersionId,k.instructions,
  k.acceptance_criteria AS acceptanceCriteria,i.completed_count AS completedCount,i.total_count AS totalCount`;
const fileFields = `f.id,f.original_name AS originalName,f.mime,f.size_bytes AS sizeBytes,f.purpose,f.status`;
const readableVersion = "cv.status IN ('PUBLISHED','UNPUBLISHED') AND cv.content_blocked_at IS NULL";
const deadlineNoticeMs = 24 * 60 * 60 * 1000;
const submissionFields = `s.id,s.task_id AS taskId,s.attempt_no AS attemptNo,s.content,s.attachment_id AS attachmentId,
  s.submitted_at AS submittedAt,v.id AS reviewId,v.reviewer_id AS reviewerId,v.decision,v.reason,v.reviewed_at AS reviewedAt`;
const mentorReviewScope = '(m.mentor_user_id=? AND NOT (e.user_id <=> m.mentor_user_id))';
const ownReviewHistory = '(v.reviewer_id=? AND NOT (e.user_id <=> v.reviewer_id))';
const latestSubmission = 'NOT EXISTS (SELECT 1 FROM practice_submissions newer WHERE newer.task_id=t.id AND newer.attempt_no>s.attempt_no)';
const reviewPopulation = `${tasks} JOIN practice_submissions s ON t.id=s.task_id LEFT JOIN practice_reviews v ON v.submission_id=s.id`;
const unprocessedPractice = `v.id IS NULL AND p.status='ACTIVE' AND k.type='PRACTICE' AND t.status='SUBMITTED'
  AND ${latestSubmission} AND s.submitted_at>=p.start_at AND s.submitted_at<p.due_at`;
const pendingPractice = `${unprocessedPractice} AND t.revision<4294967295 AND p.start_at<=? AND p.review_until>?`;
const expiredPractice = `${unprocessedPractice} AND p.review_until<=?`;

@Injectable()
export class LearningService {
  constructor(private readonly plans: PlanService) {}

  // 查询本人可见的培训及建议下一任务，并计算客户端下次刷新时间。
  async list(access: OrganizationAccess, { page = 1, pageSize = 20, status }: LearningPlanListDto) {
    const ownPlan = "e.user_id=? AND e.status='ACTIVE'";
    const actionablePlan = `${ownPlan} AND p.status='ACTIVE' AND r.outcome IS NULL AND i.completed_count<i.total_count`;
    const where = `WHERE ${ownPlan} AND p.status IN ('ACTIVE','CLOSED')${status ? ' AND p.status=?' : ''}`;
    const args = status ? [access.actorId, status] : [access.actorId];
    const now = await this.now(access);
    // 首页待办查询覆盖本人所有计划，分页和列表筛选不会让更紧急的任务消失。
    const [[{ total }], items, [next], [{ planBoundary }]] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total FROM ${joins} ${where}`, args),
      access.tx.query(`SELECT ${planFields} FROM ${joins} ${where} ORDER BY p.due_at,p.id LIMIT ? OFFSET ?`,
        [...args, pageSize, (page - 1) * pageSize]),
      access.tx.query(`SELECT t.id,k.title,k.type,p.id AS planId,p.name AS planName,p.due_at AS dueAt FROM ${tasks}
        WHERE ${actionablePlan} AND p.start_at<=? AND p.due_at>? AND t.revision<4294967295
          AND ((k.type='PRACTICE' AND t.status IN ('READY','IN_PROGRESS','REWORK'))
            OR (k.type='READ' AND t.status IN ('READY','IN_PROGRESS') AND EXISTS (
              SELECT 1 FROM course_versions cv WHERE cv.id=k.course_version_id AND ${readableVersion}
            )))
        ORDER BY p.due_at,p.id,t.stage_order,t.task_order,t.id LIMIT 1`, [access.actorId, now, now]) as Promise<{
          id: string; title: string; type: Task['type']; planId: string; planName: string; dueAt: Date;
        }[]>,
      access.tx.query(`SELECT MIN(CASE WHEN p.start_at>? THEN p.start_at ELSE p.due_at END) AS planBoundary
        FROM ${joins} WHERE ${actionablePlan} AND p.due_at>?`, [now, access.actorId, now]) as Promise<{ planBoundary: Date | null }[]>,
    ]);
    const noticeAt = next ? new Date(next.dueAt.getTime() - deadlineNoticeMs) : null;
    let nextBoundaryAt = planBoundary;
    if (noticeAt && noticeAt > now && (!nextBoundaryAt || noticeAt < nextBoundaryAt)) nextBoundaryAt = noticeAt;
    return { items, total: Number(total), page, pageSize, serverNow: now, nextBoundaryAt,
      nextTask: next ? { ...next, dueSoon: Boolean(noticeAt && noticeAt <= now) } : null };
  }

  // 读取本人单个计划的阶段和任务状态，按关闭快照展示历史。
  async plan(access: OrganizationAccess, id: string) {
    const [plan]: (Plan & { instanceId: string; templateVersionId: string })[] = await access.tx.query(
      `SELECT ${planFields},i.id AS instanceId,p.template_version_id AS templateVersionId FROM ${joins}
      WHERE p.id=? AND e.user_id=? AND e.status='ACTIVE' AND p.status IN ('ACTIVE','CLOSED')`, [id, access.actorId]);
    if (!plan) notFound();
    const { instanceId, templateVersionId, ...summary } = plan;
    const now = await this.now(access);
    const stages: { order: number; title: string }[] = await access.tx.query(
      'SELECT sort_order AS `order`,title FROM template_stages WHERE template_version_id=? ORDER BY sort_order', [templateVersionId]);
    const rows: Task[] = await access.tx.query(`SELECT ${taskFields} FROM ${tasks} WHERE i.id=? ORDER BY t.stage_order,t.task_order`, [instanceId]);
    return { ...summary, serverNow: now, nextBoundaryAt: this.boundary(plan.status, now, plan.startAt, plan.dueAt, plan.reviewUntil),
      stages: stages.map((stage) => {
        const members = rows.filter((task) => task.stageOrder === stage.order);
        return { ...stage, totalCount: members.length, completedCount: members.filter(({ status }) => status === 'DONE').length,
          tasks: members.map((task) => this.summary(task, now)) };
      }) };
  }

  // 校验任务归属后返回其内容与当前允许的学习操作。
  async task(access: OrganizationAccess, id: string) {
    const task = await this.ownedTask(access, id);
    const now = await this.now(access);
    const summary = this.summary(task, now);
    const hidden = task.status === 'LOCKED' || now < task.startAt;
    const resource = !hidden && task.courseVersionId ? await this.resource(access, task.courseVersionId) : null;
    const practice = !hidden && task.type === 'PRACTICE' ? { instructions: task.instructions, acceptanceCriteria: task.acceptanceCriteria } : null;
    const lockedReason = summary.displayStatus === 'NOT_GRADUATED' && task.status === 'SUBMITTED'
      ? '审核截止时，该实践提交仍未审核'
      : hidden ? (now < task.startAt ? '培训尚未开始' : '请完成前一阶段')
        : task.type === 'READ' && !resource ? '课程内容已阻断' : null;
    return { ...summary, allowedCommands: task.type === 'READ' && !resource ? [] : summary.allowedCommands,
      planId: task.planId, completedCount: task.completedCount, totalCount: task.totalCount, resource, practice,
      lockedReason,
      serverNow: now, nextBoundaryAt: this.boundary(task.planStatus, now, task.startAt, task.dueAt, task.reviewUntil) };
  }

  // 确认任务归属、窗口和修订后，将可开始的任务置为学习中。
  async start(access: OrganizationAccess, id: string, { revision }: TaskRevisionDto, requestId: string) {
    const task = await this.ownedTask(access, id, true);
    this.employeeWindow(task, await this.now(access));
    this.checkRevision(task, revision);
    if (task.status !== 'READY') conflict('仅待学习任务可以开始');
    if (task.courseVersionId && !await this.resource(access, task.courseVersionId)) conflict('课程内容已阻断');
    await this.updateTask(access, task, 'IN_PROGRESS');
    await recordAudit(access, requestId, 'LEARNING_TASK_START', 'LEARNING_TASK', id, { planId: task.planId });
    return this.task(access, id);
  }

  // 阅读完成与后续解锁在同一事务落库；重复请求可凭原幂等键查询结果。
  async complete(access: OrganizationAccess, id: string, { revision }: TaskRevisionDto, key: string | undefined, requestId: string) {
    const task = await this.ownedTask(access, id, true);
    const digest = this.digest({ revision }, key);
    const replay = await this.replay(access, 'COMPLETE_READ', id, key!, digest);
    if (replay) return this.task(access, id);
    const now = await this.now(access);
    this.employeeWindow(task, now);
    this.checkRevision(task, revision);
    if (task.type !== 'READ' || task.status !== 'IN_PROGRESS') conflict('仅学习中的阅读任务可以确认完成');
    if (!task.courseVersionId || !await this.resource(access, task.courseVersionId)) conflict('课程内容已阻断');
    await this.finish(access, task, now);
    await this.remember(access, 'COMPLETE_READ', id, key!, digest, id, now);
    await recordAudit(access, requestId, 'LEARNING_TASK_COMPLETE', 'LEARNING_TASK', id, { planId: task.planId });
    return this.task(access, id);
  }

  // 校验员工、窗口、修订和附件归属，写入本次实践证据并进入待审核。
  async submit(access: OrganizationAccess, id: string, dto: PracticeSubmissionDto, key: string | undefined, requestId: string) {
    const task = await this.ownedTask(access, id, true);
    const attachmentId = dto.attachmentId ?? null;
    const digest = this.digest({ revision: dto.revision, content: dto.content, attachmentId }, key);
    const existing = await this.replay(access, 'SUBMIT_PRACTICE', id, key!, digest);
    if (existing) return { data: await this.submission(access, existing), replay: true };
    const now = await this.now(access);
    this.employeeWindow(task, now);
    this.checkRevision(task, dto.revision);
    if (task.type !== 'PRACTICE' || !['IN_PROGRESS','REWORK'].includes(task.status)) conflict('当前任务不能提交实践成果');
    if (attachmentId) {
      const [attachment] = await access.tx.query(`SELECT id FROM files WHERE id=? AND owner_id=? AND purpose='PRACTICE_ATTACHMENT'
        AND status='AVAILABLE' AND (expires_at IS NULL OR expires_at>?) FOR UPDATE`, [attachmentId, access.actorId, now]);
      validate(attachment, '实践附件无效或已到期');
    }
    const [last] = await access.tx.query('SELECT attempt_no AS attempt FROM practice_submissions WHERE task_id=? ORDER BY attempt_no DESC LIMIT 1', [id]);
    const submissionId = randomUUID();
    await access.tx.query(`INSERT INTO practice_submissions (id,task_id,attempt_no,content,attachment_id,submitted_at) VALUES (?,?,?,?,?,?)`,
      [submissionId, id, (last?.attempt ?? 0) + 1, dto.content, attachmentId, now]);
    if (attachmentId) await access.tx.query('UPDATE files SET expires_at=NULL WHERE id=?', [attachmentId]);
    await this.updateTask(access, task, 'SUBMITTED');
    await this.remember(access, 'SUBMIT_PRACTICE', id, key!, digest, submissionId, now);
    await recordAudit(access, requestId, 'PRACTICE_SUBMIT', 'LEARNING_TASK', id, { planId: task.planId, submissionId });
    return { data: await this.submission(access, submissionId), replay: false };
  }

  // 分页读取本人指定任务全部实践提交及对应审核。
  async history(access: OrganizationAccess, taskId: string, { page = 1, pageSize = 20 }: PageDto) {
    const task = await this.ownedTask(access, taskId);
    const now = await this.now(access);
    const [[{ total }], rows] = await Promise.all([
      access.tx.query('SELECT COUNT(*) AS total FROM practice_submissions WHERE task_id=?', [taskId]),
      access.tx.query(`SELECT ${submissionFields} FROM practice_submissions s LEFT JOIN practice_reviews v ON v.submission_id=s.id
        WHERE s.task_id=? ORDER BY s.attempt_no DESC LIMIT ? OFFSET ?`, [taskId, pageSize, (page - 1) * pageSize]),
    ]);
    const items = await Promise.all((rows as Submission[]).map((record) => this.submissionView(access, task, record, now, false)));
    return { items, total: Number(total), page, pageSize };
  }

  // 对提交详情按员工本人、导师或历史审核关系判定可见性。
  async submission(access: OrganizationAccess, id: string) {
    const evidence = await this.findSubmission(access, id);
    const task = await this.getTask(access, evidence.taskId);
    const own = await this.isLearner(access, task);
    const currentMentor = task.mentorId === access.actorId;
    if (!own) {
      // 换导师后，原审核人仅能只读自己已处理的提交，且仍须覆盖成员当前部门。
      if (!currentMentor && evidence.reviewerId !== access.actorId) notFound();
      await this.requireReviewScope(access, task);
    }
    const now = await this.now(access);
    const latest = await this.latest(access, task.id, id);
    return this.submissionView(access, task, evidence, now,
      !own && currentMentor && !evidence.reviewId && latest && this.canReview(task, evidence.submittedAt, now));
  }

  // 按导师权限、审核分组和部门条件查询可见实践记录。
  async reviews(access: OrganizationAccess, { page = 1, pageSize = 20, group = 'PENDING', planId, deptId }: ReviewListDto) {
    const scope = await access.departments(reviewPermission);
    const now = await this.now(access);
    const groupFilter = {
      PENDING: pendingPractice, EXPIRED: expiredPractice,
      APPROVED: "v.decision='APPROVE'", RETURNED: "v.decision='RETURN'", HISTORY: '1=1',
    }[group];
    const includeOwnHistory = group === 'APPROVED' || group === 'RETURNED' || group === 'HISTORY';
    const from = `FROM ${reviewPopulation}
      WHERE (${mentorReviewScope}${includeOwnHistory ? ` OR ${ownReviewHistory}` : ''})
      AND p.status IN ('ACTIVE','CLOSED') AND (${groupFilter})
      ${scope ? 'AND e.dept_id IN (?)' : ''}${planId ? ' AND p.id=?' : ''}${deptId ? ' AND e.dept_id=?' : ''}`;
    if (scope?.size === 0) return { items: [], total: 0, page, pageSize };
    const args = [access.actorId, ...(includeOwnHistory ? [access.actorId] : []),
      ...(group === 'PENDING' ? [now, now] : group === 'EXPIRED' ? [now] : []),
      ...(scope ? [[...scope]] : []), ...(planId ? [planId] : []), ...(deptId ? [deptId] : [])];
    const [[{ total }], rows] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total ${from}`, args),
      access.tx.query(`SELECT ${taskFields},s.id AS submissionId,s.submitted_at AS submittedAt,v.decision,
        (${latestSubmission}) AS isLatest ${from} ORDER BY s.submitted_at DESC,s.id LIMIT ? OFFSET ?`, [...args, pageSize, (page - 1) * pageSize]),
    ]);
    const items = (rows as (Task & { submissionId: string; submittedAt: Date; decision: Submission['decision']; isLatest: number })[]).map((row) => {
      const actionableNow = row.mentorId === access.actorId && Number(row.isLatest) && !row.decision && this.canReview(row, row.submittedAt, now);
      const derived = this.summary(row, now).displayStatus;
      const entryGroup = row.decision === 'APPROVE' ? 'APPROVED' : row.decision === 'RETURN' ? 'RETURNED' :
        actionableNow ? 'PENDING' : Number(row.isLatest) && derived === 'REVIEW_EXPIRED_PENDING_ARCHIVE' ? 'EXPIRED' : 'HISTORY';
      return { submissionId: row.submissionId, taskId: row.id, planId: row.planId, employeeName: row.employeeName,
        taskTitle: row.title, submittedAt: row.submittedAt, group: entryGroup, displayStatus: derived,
        allowedCommands: actionableNow ? ['REVIEW'] : [], serverNow: now,
        nextBoundaryAt: this.boundary(row.planStatus, now, row.startAt, row.dueAt, row.reviewUntil) };
    });
    return { items, total: Number(total), page, pageSize };
  }

  // 在同一统计时点计算审批、审核、过期待归档和关闭待办。
  async workbench(access: OrganizationAccess, query: WorkbenchFiltersDto) {
    const asOf = await this.now(access);
    const [approval, review, management, closing] = await Promise.all([access.departmentScope(approvePermission),
      access.departmentScope(reviewPermission), access.departmentScope(planManagePermission), access.departmentScope(closePermission)]);
    if (approval === undefined && review === undefined && management === undefined) forbidden();
    const pending = new ListFilter({}, []);
    pending.add(pendingPractice, asOf, asOf);
    this.addReviewFilters(pending, query);
    const mentor = this.mentorScopePredicate(access, review);
    pending.add(mentor.sql, ...mentor.args);
    const { filter: expired } = this.expiredReviewFilter(access, query, asOf, review, management);
    const [pendingApprovals, pendingReviews, expiredReviews, pendingClosures] = await Promise.all([
      approval === undefined ? 0 : this.plans.pendingApprovalCount(access, query, approval, asOf),
      review === undefined ? 0 : pending.count(access.tx, reviewPopulation),
      review === undefined && management === undefined ? 0 : expired.count(access.tx, reviewPopulation),
      management === undefined || closing === undefined ? 0 :
        this.plans.pendingClosureFilter(access, query, management, closing, asOf).count(access.tx, 'training_plans'),
    ]);
    return { asOf, pendingApprovals, pendingReviews, expiredReviews, pendingClosures };
  }

  // 复用关闭候选条件分页列出当前操作者有权关闭的计划。
  async workbenchClosures(access: OrganizationAccess, query: WorkbenchPageDto) {
    const management = await access.departments(planManagePermission);
    const closing = await access.departments(closePermission);
    const asOf = await this.now(access);
    const page = await this.plans.pendingClosureFilter(access, query, management, closing, asOf)
      .page(access.tx, 'id,name,review_until AS reviewUntil', 'training_plans', 'review_until', query);
    return { ...page, asOf };
  }

  // 查询授权范围内的过期审核，并逐条计算计划与提交入口权限。
  async workbenchExpiredReviews(access: OrganizationAccess, query: WorkbenchPageDto) {
    const [review, management] = await Promise.all([access.departmentScope(reviewPermission), access.departmentScope(planManagePermission)]);
    if (review === undefined && management === undefined) forbidden();
    const asOf = await this.now(access);
    const { filter, manager } = this.expiredReviewFilter(access, query, asOf, review, management);
    const mentor = this.mentorScopePredicate(access, review);
    // 由 SQL 同时判断两类关联，交集中的记录只出现一次，链接也沿用各自资源权限。
    const page = await filter.page<{ canReadPlan: number; canReadSubmission: number }>(access.tx,
      `s.id AS id,p.id AS planId,p.name AS planName,e.display_name AS employeeName,k.title AS taskTitle,
      s.submitted_at AS submittedAt,p.review_until AS reviewUntil,(${mentor.sql}) AS canReadSubmission,(${manager.sql}) AS canReadPlan`,
    reviewPopulation, 'p.review_until,s.id', query, [...mentor.args, ...manager.args]);
    return { ...page, items: page.items.map((row) => ({ ...row, canReadPlan: Number(row.canReadPlan) === 1,
      canReadSubmission: Number(row.canReadSubmission) === 1 })), asOf };
  }

  private addReviewFilters(filter: ListFilter, query: WorkbenchFiltersDto) {
    if (query.planId) filter.add('p.id=?', query.planId);
    if (query.deptId) filter.add('e.dept_id=?', query.deptId);
  }

  // 构造符合当前导师归属和授权范围的审核查询条件。
  private mentorScopePredicate(access: OrganizationAccess, scope: Scope) {
    if (scope === undefined || scope?.size === 0) return { sql: 'FALSE', args: [] };
    return { sql: `${mentorReviewScope}${scope ? ` AND e.dept_id IN (${[...scope].map(() => '?').join(',')})` : ''}`,
      args: [access.actorId, ...(scope ?? [])] };
  }

  // 定义已到期未归档记录的筛选口径，并限制导师或计划管理范围。
  private expiredReviewFilter(access: OrganizationAccess, query: WorkbenchFiltersDto, asOf: Date, review: Scope, management: Scope) {
    const filter = new ListFilter({}, []);
    const mentor = this.mentorScopePredicate(access, review);
    const manager = management === undefined || management?.size === 0 ? { sql: 'FALSE', args: [] } : {
      sql: `p.owner_id=?${management ? ` AND NOT EXISTS (SELECT 1 FROM plan_members pm JOIN employees pe ON pe.id=pm.employee_id
        WHERE pm.plan_id=p.id AND pe.dept_id NOT IN (${[...management].map(() => '?').join(',')}))` : ''}`,
      args: [access.actorId, ...(management ?? [])],
    };
    filter.add(expiredPractice, asOf);
    filter.add(`((${mentor.sql}) OR (${manager.sql}))`, ...mentor.args, ...manager.args);
    this.addReviewFilters(filter, query);
    return { filter, manager };
  }

  // 从当前待办和可见历史审核记录中提取计划筛选选项。
  async reviewPlanOptions(access: OrganizationAccess, { page = 1, pageSize = 20, keyword }: ReviewPlanOptionsDto) {
    const scope = await access.departments(reviewPermission);
    if (scope?.size === 0) return { items: [], total: 0, page, pageSize };
    const from = `FROM training_plans p WHERE p.status IN ('ACTIVE','CLOSED')
      ${keyword ? 'AND LOCATE(?, p.name) > 0' : ''}
      AND EXISTS (SELECT 1 FROM plan_members m JOIN employees e ON e.id=m.employee_id
        JOIN learning_instances i ON i.plan_member_id=m.id JOIN learning_tasks t ON t.instance_id=i.id
        JOIN practice_submissions s ON s.task_id=t.id LEFT JOIN practice_reviews v ON v.submission_id=s.id
        WHERE m.plan_id=p.id AND (${mentorReviewScope} OR ${ownReviewHistory}) ${scope ? 'AND e.dept_id IN (?)' : ''})`;
    const args = [...(keyword ? [keyword] : []), access.actorId, access.actorId, ...(scope ? [[...scope]] : [])];
    const [[{ total }], items] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total ${from}`, args),
      access.tx.query(`SELECT p.id,p.name ${from} ORDER BY p.name,p.id LIMIT ? OFFSET ?`, [...args, pageSize, (page - 1) * pageSize]),
    ]);
    return { items, total: Number(total), page, pageSize };
  }

  // 审核绑定当前导师、最新提交和审核窗口，意见与任务流转一并写入。
  async review(access: OrganizationAccess, id: string, dto: PracticeReviewDto, requestId: string) {
    const original = await this.findSubmission(access, id);
    const task = await this.getTask(access, original.taskId, true);
    await this.requireMentor(access, task);
    const evidence = await this.findSubmission(access, id, true);
    const now = await this.now(access);
    if (task.planStatus !== 'ACTIVE' || now < task.startAt || now >= task.reviewUntil) {
      throw apiError(409, 'REVIEW_WINDOW_CLOSED', '当前已超出导师审核窗口');
    }
    this.checkRevision(task, dto.revision);
    if (!this.canReview(task, evidence.submittedAt, now) || evidence.reviewId || !await this.latest(access, task.id, id)) {
      conflict('只能审核最新且待审核的提交');
    }
    await access.tx.query('INSERT INTO practice_reviews (id,submission_id,reviewer_id,decision,reason,reviewed_at) VALUES (?,?,?,?,?,?)',
      [randomUUID(), id, access.actorId, dto.decision, dto.reason ?? null, now]);
    if (dto.decision === 'APPROVE') await this.finish(access, task, now);
    else await this.updateTask(access, task, 'REWORK');
    await recordAudit(access, requestId, 'PRACTICE_' + dto.decision, 'LEARNING_TASK', task.id, { planId: task.planId, submissionId: id });
    return this.submission(access, id);
  }

  // 归档在一个事务内固化每位成员的结果，供档案和统计读取。
  async close(access: OrganizationAccess, id: string, revision: number, requestId: string) {
    const manageScope = await access.departments('training:plan:create');
    const closeScope = await access.departments(closePermission);
    const [plan] = await access.tx.query('SELECT owner_id AS ownerId, status, revision, review_until AS reviewUntil FROM training_plans WHERE id=? FOR UPDATE', [id]);
    if (!plan || plan.ownerId !== access.actorId) notFound();
    const rows: { deptId: string; instanceId: string | null; status: string | null; completedCount: number; totalCount: number }[] = await access.tx.query(`
      SELECT e.dept_id AS deptId,i.id AS instanceId,i.status,i.completed_count AS completedCount,i.total_count AS totalCount
      FROM plan_members m JOIN employees e ON e.id=m.employee_id LEFT JOIN learning_instances i ON i.plan_member_id=m.id WHERE m.plan_id=?`, [id]);
    if (rows.some(({ deptId }) => (manageScope && !manageScope.has(deptId)) || (closeScope && !closeScope.has(deptId)))) forbidden();
    if (plan.status !== 'ACTIVE') conflict('仅已激活的计划可以关闭');
    if (plan.revision !== revision) throw apiError(409, 'VERSION_CONFLICT', '计划已更新，请重新加载', 40901);
    validate(revision < 4294967295 && rows.length && rows.every(({ instanceId }) => instanceId), '学习实例不完整或计划修订数已达上限');
    const now = await this.now(access);
    if (now < plan.reviewUntil && rows.some(({ status }) => status !== 'COMPLETED')) conflict('尚有员工未结业，且审核窗口仍开放');
    await access.tx.query(`INSERT INTO training_results (id,instance_id,outcome,recorded_at,evidence_summary)
      SELECT UUID(),i.id,'NOT_GRADUATED',?,JSON_OBJECT('completedCount',i.completed_count,'totalCount',i.total_count,
        'taskIds',COALESCE((SELECT JSON_ARRAYAGG(t.id) FROM learning_tasks t WHERE t.instance_id=i.id AND t.status='DONE'), JSON_ARRAY()))
      FROM learning_instances i JOIN plan_members m ON m.id=i.plan_member_id LEFT JOIN training_results r ON r.instance_id=i.id
      WHERE m.plan_id=? AND r.id IS NULL AND i.status='IN_PROGRESS'`, [now, id]);
    const [archived] = await access.tx.query(`SELECT COUNT(*) AS total FROM training_results r JOIN learning_instances i ON i.id=r.instance_id
      JOIN plan_members m ON m.id=i.plan_member_id WHERE m.plan_id=?`, [id]);
    if (Number(archived.total) !== rows.length) conflict('部分学习实例缺少归档结果');
    await access.tx.query("UPDATE training_plans SET status='CLOSED',closed_at=?,revision=revision+1 WHERE id=?", [now, id]);
    await recordAudit(access, requestId, 'TRAINING_PLAN_CLOSE', 'TRAINING_PLAN', id, { revision: revision + 1, memberCount: rows.length });
    return this.plans.get(access, id);
  }

  // 使用数据库时间统一业务截止判断。
  private async now(access: OrganizationAccess): Promise<Date> {
    return (await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now'))[0].now;
  }

  // 选取当前状态下尚未到达的最早业务时间点。
  private boundary(status: Plan['status'], now: Date, ...times: Date[]) {
    return status === 'ACTIVE' ? times.find((time) => time > now) ?? null : null;
  }

  // 推导任务的界面状态、可用命令及客户端刷新时间。
  private summary(task: Task, now: Date) {
    const { id, type, title, status, revision } = task;
    let displayStatus: string = status;
    if (status !== 'DONE') {
      if (task.planStatus === 'CLOSED' && task.outcome === 'NOT_GRADUATED') displayStatus = 'NOT_GRADUATED';
      else if (now < task.startAt) displayStatus = 'LOCKED';
      else if (status === 'SUBMITTED' && now >= task.reviewUntil) displayStatus = 'REVIEW_EXPIRED_PENDING_ARCHIVE';
    }
    const command = status === 'READY' ? 'START' : type === 'READ' && status === 'IN_PROGRESS' ? 'COMPLETE' :
      type === 'PRACTICE' && ['IN_PROGRESS','REWORK'].includes(status) ? 'SUBMIT_PRACTICE' : null;
    return { id, type, title, status, displayStatus, revision,
      allowedCommands: command && task.planStatus === 'ACTIVE' && now >= task.startAt && now < task.dueAt ? [command] : [] };
  }

  // 关联读取任务、计划、模板定义和成员信息，写操作可选择加锁。
  private async getTask(access: OrganizationAccess, id: string, lock = false): Promise<Task> {
    if (lock) {
      const [target] = await access.tx.query(`SELECT p.id AS planId,i.id AS instanceId FROM learning_tasks t
        JOIN learning_instances i ON i.id=t.instance_id JOIN plan_members m ON m.id=i.plan_member_id
        JOIN training_plans p ON p.id=m.plan_id WHERE t.id=?`, [id]);
      if (!target) notFound();
      await access.tx.query('SELECT id FROM training_plans WHERE id=? FOR UPDATE', [target.planId]);
      await access.tx.query('SELECT id FROM learning_instances WHERE id=? FOR UPDATE', [target.instanceId]);
      await access.tx.query('SELECT id FROM learning_tasks WHERE id=? FOR UPDATE', [id]);
    }
    const [task]: Task[] = await access.tx.query(`SELECT ${taskFields} FROM ${tasks}
      WHERE t.id=? AND p.status IN ('ACTIVE','CLOSED')`, [id]);
    if (!task) notFound();
    return task;
  }

  // 查验任务成员是否仍绑定当前有效员工账号。
  private async isLearner(access: OrganizationAccess, task: Task) {
    if (task.userId !== access.actorId) return false;
    const [employee] = await access.tx.query("SELECT id FROM employees WHERE id=? AND status='ACTIVE' AND user_id=?", [task.employeeId, access.actorId]);
    return Boolean(employee);
  }

  // 将员工任务读取收敛到本人所属且可见的任务。
  private async ownedTask(access: OrganizationAccess, id: string, lock = false) {
    const task = await this.getTask(access, id, lock);
    if (!await this.isLearner(access, task)) notFound();
    return task;
  }

  // 核对当前账号是任务的现任导师并具备审核范围。
  private async requireMentor(access: OrganizationAccess, task: Task) {
    if (task.mentorId !== access.actorId) notFound();
    await this.requireReviewScope(access, task);
  }

  // 按实践审核权限和实时组织范围检查访问。
  private async requireReviewScope(access: OrganizationAccess, task: Task) {
    if (task.userId === access.actorId) forbidden();
    const scope = await access.departments(reviewPermission);
    if (scope && !scope.has(task.deptId)) forbidden();
  }

  // 验证计划已激活且当前仍在员工学习操作时段内。
  private employeeWindow(task: Task, now: Date) {
    if (task.planStatus !== 'ACTIVE' || now < task.startAt || now >= task.dueAt) {
      throw apiError(409, 'TRAINING_WINDOW_CLOSED', '当前已超出员工学习窗口');
    }
  }

  // 判断本次提交是否符合独立的审核截止窗口。
  private canReview(task: Task, submittedAt: Date, now: Date) {
    return task.type === 'PRACTICE' && task.planStatus === 'ACTIVE' && task.status === 'SUBMITTED'
      && task.revision < 4294967295 && now >= task.startAt && now < task.reviewUntil
      && submittedAt >= task.startAt && submittedAt < task.dueAt;
  }

  // 拒绝基于旧任务修订的状态变更。
  private checkRevision(task: Task, revision: number) {
    if (task.revision !== revision) throw apiError(409, 'VERSION_CONFLICT', '任务已更新，请重新加载', 40901);
    if (revision >= 4294967295) conflict('任务修订数已达上限');
  }

  private updateTask(access: OrganizationAccess, task: Task, status: Task['status'], at: Date | null = null) {
    return access.tx.query('UPDATE learning_tasks SET status=?,revision=revision+1,completed_at=? WHERE id=?', [status, at, task.id]);
  }

  // 完成当前任务，刷新实例进度并解锁符合顺序条件的后续任务。
  private async finish(access: OrganizationAccess, task: Task, now: Date) {
    await this.updateTask(access, task, 'DONE', now);
    const rows: { id: string; stageOrder: number; status: Task['status'] }[] = await access.tx.query(
      'SELECT id,stage_order AS stageOrder,status FROM learning_tasks WHERE instance_id=? ORDER BY stage_order,task_order', [task.instanceId]);
    if (!rows.some((row) => row.stageOrder === task.stageOrder && row.status !== 'DONE')) {
      await access.tx.query("UPDATE learning_tasks SET status='READY',revision=revision+1 WHERE instance_id=? AND stage_order=? AND status='LOCKED'",
        [task.instanceId, task.stageOrder + 1]);
    }
    const done = rows.filter(({ status }) => status === 'DONE');
    if (!rows.length || rows.length !== task.totalCount) conflict('学习任务集合不完整');
    const graduated = done.length === rows.length;
    await access.tx.query('UPDATE learning_instances SET completed_count=?,status=?,completed_at=? WHERE id=?',
      [done.length, graduated ? 'COMPLETED' : 'IN_PROGRESS', graduated ? now : null, task.instanceId]);
    if (graduated) await access.tx.query(`INSERT INTO training_results (id,instance_id,outcome,recorded_at,evidence_summary)
      VALUES (?,?,'GRADUATED',?,?)`, [randomUUID(), task.instanceId, now,
      JSON.stringify({ completedCount: done.length, totalCount: rows.length, taskIds: done.map(({ id }) => id) })]);
  }

  private digest(payload: object, key?: string) {
    validate(typeof key === 'string' && /^[!-~]{1,128}$/.test(key), '请提供有效的 Idempotency-Key');
    return createHash('sha256').update(JSON.stringify(payload)).digest();
  }

  // 查询当前命令的幂等记录，阻止同一键提交不同内容。
  private async replay(access: OrganizationAccess, command: string, id: string, key: string, digest: Buffer) {
    const [row]: { payload: Buffer; ref: string }[] = await access.tx.query(`SELECT payload_hash AS payload,response_ref AS ref
      FROM idempotency_records WHERE actor_id=? AND command=? AND resource_key=? AND idempotency_key=?`,
    [access.actorId, command, id, key]);
    if (row && !row.payload.equals(digest)) throw apiError(409, 'IDEMPOTENCY_KEY_REUSED', '幂等标识已用于其他请求内容');
    return row?.ref;
  }

  // 在同一事务写入幂等结果引用，供重试返回原结果。
  private remember(access: OrganizationAccess, command: string, id: string, key: string, digest: Buffer, ref: string, now: Date) {
    return access.tx.query(`INSERT INTO idempotency_records (id,actor_id,command,resource_key,idempotency_key,payload_hash,response_ref,created_at)
      VALUES (?,?,?,?,?,?,?,?)`, [randomUUID(), access.actorId, command, id, key, digest, ref, now]);
  }

  // 读取学习实例已引用的课程版本及可见附件。
  private async resource(access: OrganizationAccess, id: string) {
    const [resource] = await access.tx.query(`SELECT cv.id AS versionId,cv.title,cv.content FROM course_versions cv WHERE cv.id=?
      AND ${readableVersion}`, [id]);
    if (!resource) return null;
    const files = await access.tx.query(`SELECT ${fileFields} FROM course_version_files cvf JOIN files f ON f.id=cvf.file_id
      WHERE cvf.course_version_id=? AND f.purpose='COURSE_RESOURCE' AND f.status='AVAILABLE'
      AND (f.expires_at IS NULL OR f.expires_at>UTC_TIMESTAMP(3)) ORDER BY f.id`, [id]);
    return { ...resource, files: files.map((file: { sizeBytes: string | number }) => ({ ...file, sizeBytes: Number(file.sizeBytes) })) };
  }

  private async findSubmission(access: OrganizationAccess, id: string, lock = false): Promise<Submission> {
    if (lock) await access.tx.query('SELECT id FROM practice_submissions WHERE id=? FOR UPDATE', [id]);
    const [row] = await access.tx.query(`SELECT ${submissionFields} FROM practice_submissions s
      LEFT JOIN practice_reviews v ON v.submission_id=s.id WHERE s.id=?`, [id]);
    if (!row) notFound();
    return row;
  }

  // 检查当前实践是否为任务的最后一次提交。
  private async latest(access: OrganizationAccess, taskId: string, submissionId: string) {
    const [latest] = await access.tx.query('SELECT id FROM practice_submissions WHERE task_id=? ORDER BY attempt_no DESC LIMIT 1', [taskId]);
    return latest?.id === submissionId;
  }

  // 组装实践正文、审核与附件，并根据权限返回可操作状态。
  private async submissionView(access: OrganizationAccess, task: Task, evidence: Submission, now: Date, reviewable: boolean) {
    const { id, taskId, attemptNo, content, submittedAt, reviewId, reviewerId, decision, reason, reviewedAt } = evidence;
    const [file] = evidence.attachmentId ? await access.tx.query(`SELECT ${fileFields} FROM files f WHERE f.id=?
      AND f.purpose='PRACTICE_ATTACHMENT' AND f.status='AVAILABLE' AND (f.expires_at IS NULL OR f.expires_at>UTC_TIMESTAMP(3))`, [evidence.attachmentId]) : [];
    return { id, taskId, attemptNo, content, submittedAt, attachment: file ? { ...file, sizeBytes: Number(file.sizeBytes) } : null,
      review: reviewId ? { id: reviewId, reviewerId, decision, reason, reviewedAt } : null, taskRevision: task.revision,
      context: { employeeName: task.employeeName, taskTitle: task.title, instructions: task.instructions, acceptanceCriteria: task.acceptanceCriteria },
      displayStatus: this.summary(task, now).displayStatus, allowedCommands: reviewable ? ['REVIEW'] : [], serverNow: now,
      nextBoundaryAt: this.boundary(task.planStatus, now, task.startAt, task.dueAt, task.reviewUntil) };
  }
}
