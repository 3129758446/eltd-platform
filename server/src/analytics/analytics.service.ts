// 集中计算培训汇总与成员明细，同时为导出复用同一批成员选取条件和统计时点。
import { Injectable } from '@nestjs/common';
import { archivedProgress } from '../learning/archived-progress';
import { OrganizationAccess } from '../organization/organization-access';
import { AnalyticsFilterDto, AnalyticsMembersDto, AnalyticsPlansDto, ResultExportFilterDto } from './analytics.dto';

const permission = 'analytics:read';
const overdueStates = "('OVERDUE_REVIEW_OPEN','OVERDUE_AWAITING_ARCHIVE')";
type Counts = { memberCount: number; graduatedCount: number; overdueCount: number; overdueReviewOpenCount: number;
  overdueAwaitingArchiveCount: number; notGraduatedCount: number };
type DepartmentCounts = Counts & { deptSnapshotId: string; deptSnapshotName: string };
type MemberCounts = { completedCount: number | string | null; totalCount: number | string | null; evidenceSummary: unknown };
type MemberRow = MemberCounts & { id: string; planId: string; planName: string; planStatus: string; employeeId: string; employeeName: string;
  deptSnapshotId: string; deptSnapshotName: string; dueAt: Date; reviewUntil: Date; memberState: string };
const memberFields = `id,planId,planName,planStatus,employeeId,employeeName,deptSnapshotId,deptSnapshotName,
  completedCount,totalCount,evidenceSummary,dueAt,reviewUntil,memberState`;

// 统一转换统计明细的成员、进度和结果字段。
function memberView({ completedCount, totalCount, evidenceSummary, ...item }: MemberRow) {
  return { ...item, ...(archivedProgress(evidenceSummary) ?? {
    completedCount: completedCount === null ? null : Number(completedCount), totalCount: totalCount === null ? null : Number(totalCount),
  }) };
}

// 把聚合查询的计数换成 API 指标，并处理零分母。
function metrics(counts: Counts) {
  return { ...counts, completionRate: counts.memberCount ? counts.graduatedCount / counts.memberCount : null };
}

@Injectable()
export class AnalyticsService {
  // 按当前权限范围统计总体及分部门结果。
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

  // 按统计时间和指标筛选分页返回成员明细。
  async members(access: OrganizationAccess, { page = 1, pageSize = 20, metric = 'ALL', ...query }: AnalyticsMembersDto) {
    const scope = await access.departments(permission);
    const asOf = await this.now(access);
    const { from, args } = this.selected({ ...query, metric }, scope, asOf);
    const [[{ total }], items] = await Promise.all([
      access.tx.query(`SELECT COUNT(*) AS total ${from}`, args),
      access.tx.query(`SELECT ${memberFields} ${from} ORDER BY activatedAt DESC,planId,id LIMIT ? OFFSET ?`,
      [...args, pageSize, (page - 1) * pageSize]),
    ]);
    return { asOf, items: (items as MemberRow[]).map(memberView), total: Number(total), page, pageSize };
  }

  // 检查统计所选成员中是否存在超出允许导出范围的人员。
  async exportHasOutsideScope(access: OrganizationAccess, filter: ResultExportFilterDto, asOf: Date,
    scope: Set<string> | null, permitted: Set<string> | null) {
    if (permitted === null || scope !== null && [...scope].every((id) => permitted.has(id))) return false;
    const { from, args } = this.selected(filter, scope, asOf);
    const [outside] = await access.tx.query(`SELECT 1 ${from}${permitted.size ? ' AND currentDeptId NOT IN (?)' : ''} LIMIT 1`,
      permitted.size ? [...args, [...permitted]] : args);
    return Boolean(outside);
  }

  // 按稳定顺序读取一批用于导出的成员数据。
  async exportRows(access: OrganizationAccess, filter: ResultExportFilterDto, scope: Set<string> | null, asOf: Date, after: string | null) {
    const { from, args } = this.selected(filter, scope, asOf);
    const rows: MemberRow[] = await access.tx.query(`SELECT ${memberFields} ${from}${after ? ' AND id>?' : ''} ORDER BY id LIMIT 500`,
      after ? [...args, after] : args);
    return rows.map(memberView);
  }

  // 在统一统计成员范围内应用计划、部门和指标过滤。
  private selected({ metric = 'ALL', ...query }: ResultExportFilterDto, scope: Set<string> | null, asOf: Date) {
    const population = this.population(query, scope, asOf);
    const predicate = metric === 'ALL' ? '1=1' : metric === 'OVERDUE' ? `memberState IN ${overdueStates}` : 'memberState=?';
    return { from: `FROM (${population.sql}) visible WHERE ${predicate}`,
      args: metric === 'ALL' || metric === 'OVERDUE' ? population.args : [...population.args, metric] };
  }

  // 按当前统计范围搜索可用计划选项。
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

  // 从计划成员、学习实例和归档结果构造共同统计样本。
  private population({ planId, deptId }: AnalyticsFilterDto, scope: Set<string> | null, asOf: Date) {
    const scoped = this.scopeClause(scope);
    // 归属用于权限，部门快照用于报表分组。同一套事实供汇总、筛选和后续导出复用。
    return { sql: `SELECT m.id,p.id AS planId,p.name AS planName,p.status AS planStatus,p.activated_at AS activatedAt,
      m.employee_id AS employeeId,e.display_name AS employeeName,e.dept_id AS currentDeptId,m.dept_snapshot_id AS deptSnapshotId,m.dept_snapshot_name AS deptSnapshotName,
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

  // 将部门范围转换为查询条件和参数。
  private scopeClause(scope: Set<string> | null) {
    if (scope === null) return { sql: '', args: [] };
    return { sql: scope.size ? ' AND e.dept_id IN (?)' : ' AND 1=0', args: scope.size ? [[...scope]] : [] };
  }

  // 取数据库时间作为本次统计和到期判断的基准。
  private async now(access: OrganizationAccess): Promise<Date> {
    return (await access.tx.query('SELECT UTC_TIMESTAMP(3) AS now'))[0].now;
  }
}
