import { MigrationInterface, QueryRunner } from 'typeorm';

const migration = 'ApplyEltdRbacV21797522000000';
const additions = [
  ['admin', ['job:read', 'employee:import']],
  ['eltd:training-hr', ['org:read', 'employee:read', 'training:plan:reassign-mentor', 'training:profile:read', 'analytics:export', 'job:read']],
  ['eltd:mentor', ['workspace:admin']],
] as const;
const optionalHr = ['resource:category:manage', 'resource:course:manage', 'resource:course:publish',
  'training:template:manage', 'training:template:publish', 'training:plan:direct-publish', 'training:plan:transfer-owner',
  'employee:manage', 'employee:bind', 'employee:import', 'analytics:export:manage'];
type Change = { id: string; added: string[]; removed: string[] };

export class ApplyEltdRbacV21797522000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`INSERT INTO permissions (id,code,name) VALUES
      (UUID(),'job:read','查看授权异步作业'),(UUID(),'employee:import','发起员工 Excel 导入')
      ON DUPLICATE KEY UPDATE id=id`);
    await runner.query("UPDATE permissions SET name='管理本人培训计划草稿及提交/撤回' WHERE code='training:plan:create'");
    for (const [role, expected] of additions) {
      const [row]: { id: string }[] = await runner.query('SELECT id FROM roles WHERE code=? FOR UPDATE', [role]);
      if (!row) throw new Error('系统角色不存在：' + role);
      const codes = role === 'eltd:training-hr' ? [...expected, ...optionalHr] : expected;
      const rows: { id: string; code: string; linked: number | string }[] = await runner.query(`SELECT p.id,p.code,rp.role_id IS NOT NULL AS linked
        FROM permissions p LEFT JOIN role_permissions rp ON rp.permission_id=p.id AND rp.role_id=?
        WHERE p.code IN (?)`, [row.id, codes]);
      if (expected.some((code) => !rows.some((item) => item.code === code))) throw new Error('缺少 RBAC 权限：' + role);
      const added = rows.filter(({ code, linked }) => Number(linked) === 0 && expected.some((item) => item === code)).map(({ id }) => id);
      const removed = role === 'eltd:training-hr'
        ? rows.filter(({ code, linked }) => Number(linked) === 1 && optionalHr.includes(code)).map(({ id }) => id) : [];
      await this.update(runner, { id: row.id, added, removed }, 'APPLY_RBAC_DEFAULTS', role);
    }
  }

  async down(runner: QueryRunner) {
    const changes: { detail: Change & { role: string } }[] = await runner.query(`SELECT safe_detail AS detail FROM audit_logs
      WHERE request_id=? AND action='APPLY_RBAC_DEFAULTS' ORDER BY created_at DESC,id DESC LIMIT 3`, [migration]);
    if (changes.length !== additions.length) throw new Error('缺少回滚所需的 RBAC 权限差集');
    for (const { detail } of changes) {
      await this.update(runner, { id: detail.id, added: detail.removed, removed: detail.added }, 'REVERT_RBAC_DEFAULTS', detail.role);
    }
    await runner.query("UPDATE permissions SET name='管理本人培训计划草稿' WHERE code='training:plan:create'");
    // 自定义角色可能已引用新增能力，回退只恢复预置角色的差集。
  }

  private async update(runner: QueryRunner, { id, added, removed }: Change, action: string, role: string) {
    if (removed.length) await runner.query('DELETE FROM role_permissions WHERE role_id=? AND permission_id IN (?)', [id, removed]);
    if (added.length) await runner.query('INSERT INTO role_permissions (role_id,permission_id) VALUES ? ON DUPLICATE KEY UPDATE role_id=role_id',
      [added.map((permissionId) => [id, permissionId])]);
    if (added.length || removed.length) {
      await runner.query('UPDATE roles SET authz_revision=authz_revision+1 WHERE id=?', [id]);
      await runner.query(`UPDATE users u JOIN user_roles ur ON ur.user_id=u.id
        SET u.authz_revision=u.authz_revision+1 WHERE ur.role_id=?`, [id]);
    }
    await runner.query(`INSERT INTO audit_logs (id,actor_id,action,resource_type,resource_id,request_id,safe_detail,created_at)
      VALUES (UUID(),NULL,?,'ROLE',?,?,?,UTC_TIMESTAMP(3))`, [action, id, migration, JSON.stringify({ id, role, added, removed })]);
  }
}
