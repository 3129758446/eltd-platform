import { Injectable } from '@nestjs/common';
import { forbidden, ListFilter, notFound, OrganizationAccess } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import { profileReadScope } from './profile-access';

type ProfilePlan = { id: string; name: string; mode: 'QUICK' | 'PHASED'; status: 'ACTIVE' | 'CLOSED'; startAt: Date; dueAt: Date;
  reviewUntil: Date; outcome: 'GRADUATED' | 'NOT_GRADUATED' | null; completedCount: number; totalCount: number };
type PlanRow = ProfilePlan & { instanceId: string; positionLabel: string | null; recordedAt: Date | null;
  evidenceSummary: { completedCount?: number; totalCount?: number } | null };
type CompletedTask = { id: string; instanceId: string; courseTitle: string | null };
const visiblePlans = `learning_instances i JOIN plan_members m ON m.id=i.plan_member_id JOIN training_plans p ON p.id=m.plan_id`;
const visible = "m.employee_id=? AND p.status IN ('ACTIVE','CLOSED')";
const archivedTask = "JSON_CONTAINS(r.evidence_summary,JSON_QUOTE(t.id),'$.taskIds')";

@Injectable()
export class TrainingProfileService {
  async profile(access: OrganizationAccess, employeeId: string | undefined, pagination: PageDto) {
    const employee = await this.employee(access, employeeId);
    const filter = new ListFilter({}, []);
    filter.add(visible, employee.id);
    const { items, ...page } = await filter.page<PlanRow>(access.tx,
      `p.id,p.name,p.mode,p.status,p.start_at AS startAt,p.due_at AS dueAt,p.review_until AS reviewUntil,
      i.completed_count AS completedCount,i.total_count AS totalCount,r.outcome,i.id AS instanceId,r.recorded_at AS recordedAt,
      r.evidence_summary AS evidenceSummary,COALESCE(m.position_snapshot_name,pos.code) AS positionLabel`,
    `${visiblePlans} LEFT JOIN training_results r ON r.instance_id=i.id LEFT JOIN positions pos ON pos.id=m.position_snapshot`,
    'p.activated_at DESC,p.id DESC', pagination);
    const completed = new Map<string, CompletedTask[]>();
    const tasks: CompletedTask[] = items.length ? await access.tx.query(`SELECT t.id,t.instance_id AS instanceId,cv.title AS courseTitle
      FROM learning_tasks t JOIN template_tasks k ON k.id=t.template_task_id LEFT JOIN course_versions cv ON cv.id=k.course_version_id
      LEFT JOIN training_results r ON r.instance_id=t.instance_id WHERE t.instance_id IN (?)
        AND CASE WHEN JSON_TYPE(JSON_EXTRACT(r.evidence_summary,'$.taskIds'))='ARRAY' THEN ${archivedTask} ELSE t.status='DONE' END
      ORDER BY t.instance_id,t.stage_order,t.task_order`, [items.map(({ instanceId }) => instanceId)]) : [];
    for (const task of tasks) {
      const group = completed.get(task.instanceId) ?? [];
      group.push(task);
      completed.set(task.instanceId, group);
    }
    return { employeeId: employee.id, employeeName: employee.name, ...page,
      items: items.map(({ instanceId, positionLabel, recordedAt, evidenceSummary, ...plan }) => {
        // 归档进度独立于学习实例在旧数据修整时的状态。缺少有效快照的旧档案沿用实例进度。
        const { completedCount, totalCount } = evidenceSummary ?? {};
        const hasProgress = typeof completedCount === 'number' && typeof totalCount === 'number' &&
          Number.isInteger(completedCount) && Number.isInteger(totalCount) && totalCount > 0 && completedCount >= 0 && completedCount <= totalCount;
        const progress = hasProgress ? { ...plan, completedCount, totalCount } : plan;
        const evidence = completed.get(instanceId) ?? [];
        const completedTags = plan.outcome === 'GRADUATED' ? [...new Set([positionLabel, ...evidence.map(({ courseTitle }) => courseTitle)]
          .filter((title): title is string => Boolean(title)))] : [];
        return { plan: progress, completedTags, evidenceTaskIds: evidence.map(({ id }) => id), recordedAt };
      }) };
  }

  async tasks(access: OrganizationAccess, employeeId: string | undefined, planId: string, pagination: PageDto) {
    const instanceId = await this.instance(access, employeeId, planId);
    const filter = new ListFilter({}, []);
    filter.add('t.instance_id=?', instanceId);
    const page = await filter.page<{ id: string; title: string; type: 'READ' | 'PRACTICE'; status: string; completedAt: Date | null;
      courseTitle: string | null; submissionCount: number | string }>(access.tx, `t.id AS id,k.title,k.type,
      CASE WHEN ${archivedTask} THEN 'DONE' ELSE t.status END AS status,t.completed_at AS completedAt,cv.title AS courseTitle,
      (SELECT COUNT(*) FROM practice_submissions s WHERE s.task_id=t.id) AS submissionCount`,
    `learning_tasks t JOIN template_tasks k ON k.id=t.template_task_id LEFT JOIN course_versions cv ON cv.id=k.course_version_id
      LEFT JOIN training_results r ON r.instance_id=t.instance_id`,
    't.stage_order,t.task_order,t.id', pagination);
    return { ...page, items: page.items.map((item) => ({ ...item, submissionCount: Number(item.submissionCount) })) };
  }

  async submissions(access: OrganizationAccess, employeeId: string | undefined, planId: string, taskId: string, pagination: PageDto) {
    const instanceId = await this.instance(access, employeeId, planId);
    const [task] = await access.tx.query(`SELECT t.id FROM learning_tasks t JOIN template_tasks k ON k.id=t.template_task_id
      WHERE t.id=? AND t.instance_id=? AND k.type='PRACTICE'`, [taskId, instanceId]);
    if (!task) notFound();
    const filter = new ListFilter({}, []);
    filter.add('s.task_id=?', taskId);
    type EvidenceRow = { id: string; attemptNo: number; content: string; submittedAt: Date; fileId: string | null; fileName: string | null;
      reviewerId: string | null; reviewerName: string | null; decision: 'APPROVE' | 'RETURN' | null; reason: string | null; reviewedAt: Date | null };
    const page = await filter.page<EvidenceRow>(access.tx,
      `s.id AS id,s.attempt_no AS attemptNo,s.content,s.submitted_at AS submittedAt,f.id AS fileId,f.original_name AS fileName,
      v.reviewer_id AS reviewerId,u.display_name AS reviewerName,v.decision,v.reason,v.reviewed_at AS reviewedAt`,
    `practice_submissions s LEFT JOIN practice_reviews v ON v.submission_id=s.id LEFT JOIN users u ON u.id=v.reviewer_id
      LEFT JOIN files f ON f.id=s.attachment_id AND f.purpose='PRACTICE_ATTACHMENT' AND f.status='AVAILABLE'
        AND (f.expires_at IS NULL OR f.expires_at>UTC_TIMESTAMP(3))`, 's.attempt_no DESC,s.id', pagination);
    return { ...page, items: page.items.map(({ fileId, fileName, reviewerId, reviewerName, decision, reason, reviewedAt, ...submission }) => ({
      ...submission, attachment: fileId ? { id: fileId, originalName: fileName } : null,
      review: decision ? { reviewerId, reviewerName, decision, reason, reviewedAt } : null,
    })) };
  }

  private async instance(access: OrganizationAccess, employeeId: string | undefined, planId: string) {
    const employee = await this.employee(access, employeeId);
    const [instance]: { id: string }[] = await access.tx.query(`SELECT i.id FROM ${visiblePlans} WHERE ${visible} AND p.id=?`, [employee.id, planId]);
    if (!instance) notFound();
    return instance.id;
  }

  private async employee(access: OrganizationAccess, id?: string) {
    if (!id) {
      const [own]: { id: string; name: string }[] = await access.tx.query(`SELECT id,display_name AS name FROM employees
        WHERE user_id=? AND status='ACTIVE'`, [access.actorId]);
      if (!own) notFound();
      return own;
    }
    const scope = await profileReadScope(access);
    if (scope === undefined) forbidden();
    const [employee]: { id: string; name: string; deptId: string }[] = await access.tx.query('SELECT id,display_name AS name,dept_id AS deptId FROM employees WHERE id=?', [id]);
    if (!employee) notFound();
    if (scope && !scope.has(employee.deptId)) forbidden();
    return employee;
  }
}
