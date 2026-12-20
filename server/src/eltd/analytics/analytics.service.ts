import { Injectable } from '@nestjs/common';
import { archivedProgress } from '../learning/archived-progress';
import { OrganizationAccess } from '../organization/organization-access';
import { AnalyticsFilterDto, AnalyticsMembersDto, AnalyticsPlansDto } from './analytics.dto';

const permission = 'analytics:read';
const overdueStates = "('OVERDUE_REVIEW_OPEN','OVERDUE_AWAITING_ARCHIVE')";
type Counts = { memberCount: number; graduatedCount: number; overdueCount: number; overdueReviewOpenCount: number;
  overdueAwaitingArchiveCount: number; notGraduatedCount: number };
type DepartmentCounts = Counts & { deptSnapshotId: string; deptSnapshotName: string };
type MemberCounts = { completedCount: number | string | null; totalCount: number | string | null; evidenceSummary: unknown };

function metrics(counts: Counts) {
  return { ...counts, completionRate: counts.memberCount ? counts.graduatedCount / counts.memberCount : null };
}

@Injectable()
export class AnalyticsService {
  async summary(access: OrganizationAccess, query: AnalyticsFilterDto) {
    const scope = await access.departments(permission);
    const asOf = await this.now(access);
    const population = this.population(query, scope, asOf);
    const raw: DepartmentCounts[] = await access.tx.query(`WITH visible AS (${population.sql}), snapshots AS (
      SELECT deptSnapshotId,deptSnapshotName,memberState,
        ROW_NUMBER() OVER (PARTITION BY deptSnapshotId ORDER BY activatedAt DESC,planId DESC,id DESC) AS snapshotRank FROM visible
    ) SELECT deptSnapshotId,MAX(CASE WHEN snapshotRank=1 THEN deptSnapshotName END) AS deptSnapshotName,
      COUNT(*) AS memberCount,SUM(memberState='GRADUATED') AS graduatedCount,SUM(memberState IN ${overdueStates}) AS overdueCount,
      SUM(memberState='OVERDUE_REVIEW_OPEN') AS overdueReviewOpenCount,SUM(memberState='OVERDUE_AWAITING_ARCHIVE') AS overdueAwaitingArchiveCount,
      SUM(memberState='NOT_GRADUATED') AS notGraduatedCount FROM snapshots GROUP BY deptSnapshotId ORDER BY deptSnapshotName,deptSnapshotId`, population.args);
    const overall: Counts = { memberCount: 0, graduatedCount: 0, overdueCount: 0, overdueReviewOpenCount: 0,
      overdueAwaitingArchiveCount: 0, notGraduatedCount: 0 };
    const rows = raw.map(({ deptSnapshotId, deptSnapshotName, ...counts }) => {
      // MySQL 聚合字段可能按字符串返回，计算分母和分子前统一转成数值。
      for (const key of Object.keys(overall) as (keyof Counts)[]) {
        counts[key] = Number(counts[key]);
        overall[key] += counts[key];
      }
      return { deptSnapshotId, deptSnapshotName, ...metrics(counts) };
    });
    return { asOf, overall: metrics(overall), rows };
  }

  async members(access: OrganizationAccess, { page = 1, pageSize = 20, metric = 'ALL', ...query }: AnalyticsMembersDto) {
    const scope = await access.departments(permission);
    const asOf = await this.now(access);
    const population = this.population(query, scope, asOf);
    const filter = metric === 'ALL' ? '' : metric === 'OVERDUE' ? ` WHERE memberState IN ${overdueStates}` : ' WHERE memberState=?';
    const args = metric === 'ALL' || metric === 'OVERDUE' ? population.args : [...population.args, metric];
    const visible = `WITH visible AS (${population.sql})`;
    const [[{ total }], items] = await Promise.all([
      access.tx.query(`${visible} SELECT COUNT(*) AS total FROM visible${filter}`, args),
      access.tx.query(`${visible} SELECT id,planId,planName,planStatus,employeeId,employeeName,deptSnapshotId,deptSnapshotName,
        completedCount,totalCount,evidenceSummary,dueAt,reviewUntil,memberState FROM visible${filter} ORDER BY activatedAt DESC,planId,id LIMIT ? OFFSET ?`,
      [...args, pageSize, (page - 1) * pageSize]),
    ]);
    return { asOf, items: (items as MemberCounts[]).map(({ completedCount, totalCount, evidenceSummary, ...item }) => ({ ...item,
      ...(archivedProgress(evidenceSummary) ?? {
        completedCount: completedCount === null ? null : Number(completedCount),
        totalCount: totalCount === null ? null : Number(totalCount),
      }),
    })), total: Number(total), page, pageSize };
  }

  async planOptions(access: OrganizationAccess, { page = 1, pageSize = 20, keyword }: AnalyticsPlansDto) {
    const scope = await access.departments(permission);
    const scoped = this.scopeClause(scope);
    const from = `FROM training_plans p WHERE p.status IN ('ACTIVE','CLOSED')${keyword ? ' AND LOCATE(?,p.name)>0' : ''}
      AND EXISTS (SELECT 1 FROM plan_members m JOIN employees e ON e.id=m.employee_id WHERE m.plan_id=p.id${scoped.sql})`;
    const args = [...(keyword ? [keyword] : []), ...scoped.args];
    const [[{ total }], items] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total ${from}`, args),
      access.tx.query(`SELECT p.id,p.name ${from} ORDER BY p.activated_at DESC,p.id LIMIT ? OFFSET ?`, [...args, pageSize, (page - 1) * pageSize]),
    ]);
    return { items, total: Number(total), page, pageSize };
  }

  private population({ planId, deptId }: AnalyticsFilterDto, scope: Set<string> | null, asOf: Date) {
    const scoped = this.scopeClause(scope);
    // 归属用于权限，部门快照用于报表分组。同一套事实供汇总、筛选和后续导出复用。
    return { sql: `SELECT m.id,p.id AS planId,p.name AS planName,p.status AS planStatus,p.activated_at AS activatedAt,
      m.employee_id AS employeeId,e.display_name AS employeeName,m.dept_snapshot_id AS deptSnapshotId,m.dept_snapshot_name AS deptSnapshotName,
      p.due_at AS dueAt,p.review_until AS reviewUntil,i.completed_count AS completedCount,i.total_count AS totalCount,r.evidence_summary AS evidenceSummary,
      CASE WHEN r.outcome='GRADUATED' THEN 'GRADUATED'
        WHEN p.status='CLOSED' AND r.outcome='NOT_GRADUATED' THEN 'NOT_GRADUATED'
        WHEN i.id IS NULL OR p.status='CLOSED' THEN 'NOT_RECORDED'
        WHEN p.review_until<=? THEN 'OVERDUE_AWAITING_ARCHIVE'
        WHEN p.due_at<=? THEN 'OVERDUE_REVIEW_OPEN' ELSE 'IN_PROGRESS' END AS memberState
      FROM plan_members m JOIN training_plans p ON p.id=m.plan_id JOIN employees e ON e.id=m.employee_id
      LEFT JOIN learning_instances i ON i.plan_member_id=m.id LEFT JOIN training_results r ON r.instance_id=i.id
      WHERE p.status IN ('ACTIVE','CLOSED')${scoped.sql}${planId ? ' AND p.id=?' : ''}${deptId ? ' AND m.dept_snapshot_id=?' : ''}`,
      args: [asOf, asOf, ...scoped.args, ...(planId ? [planId] : []), ...(deptId ? [deptId] : [])],
    };
  }

  private scopeClause(scope: Set<string> | null) {
    if (scope === null) return { sql: '', args: [] };
    return { sql: scope.size ? ' AND e.dept_id IN (?)' : ' AND 1=0', args: scope.size ? [[...scope]] : [] };
  }

  private async now(access: OrganizationAccess): Promise<Date> {
    return (await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now'))[0].now;
  }
}
