import { MigrationInterface, QueryRunner } from 'typeorm';

const additions = [
  ['eltd:training-hr', [
    'workspace:admin', 'resource:read', 'resource:category:manage', 'resource:course:manage', 'resource:course:publish',
    'training:template:read', 'training:template:manage', 'training:template:publish',
  ]],
  ['eltd:department-lead', ['workspace:admin', 'org:read', 'employee:read', 'training:profile:read']],
] as const;

export class AlignEltdBusinessRolePermissions1797521000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    for (const [role, permissions] of additions) {
      const [preset] = await runner.query('SELECT id FROM roles WHERE code=?', [role]);
      const rows: { id: string }[] = await runner.query('SELECT id FROM permissions WHERE code IN (?)', [permissions]);
      if (!preset || rows.length !== permissions.length) throw new Error('角色或权限种子不完整：' + role);
      // 只补缺少的权限关联，保留角色 ID 和原有账号的部门授权。
      await runner.query('INSERT INTO role_permissions (role_id,permission_id) VALUES ? ON DUPLICATE KEY UPDATE role_id=role_id',
        [rows.map(({ id }) => [preset.id, id])]);
    }
  }

  async down(runner: QueryRunner) {
    for (const [role, permissions] of additions) {
      await runner.query(`DELETE rp FROM role_permissions rp JOIN roles r ON r.id=rp.role_id
        JOIN permissions p ON p.id=rp.permission_id WHERE r.code=? AND p.code IN (?)`, [role, permissions]);
    }
  }
}
