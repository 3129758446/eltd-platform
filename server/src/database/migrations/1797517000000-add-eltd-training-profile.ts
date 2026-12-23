import { MigrationInterface, QueryRunner } from 'typeorm';

const permission = 'training:profile:read';

export class AddEltdTrainingProfile1797517000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    if (!await runner.hasColumn('plan_members', 'position_snapshot_name')) {
      // 历史记录不回填当前岗位名称，读取时沿用原岗位的稳定编码。
      await runner.query('ALTER TABLE plan_members ADD COLUMN position_snapshot_name VARCHAR(120) NULL');
    }
    await runner.query('INSERT INTO permissions (id,code,name) VALUES (UUID(),?,?) ON DUPLICATE KEY UPDATE id=id',
      [permission, '查看授权员工的培训档案与证据']);
    await runner.query(`INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
      WHERE r.code='admin' AND p.code=? ON DUPLICATE KEY UPDATE role_id=role_id`, [permission]);
  }

  async down(runner: QueryRunner) {
    if (await runner.hasColumn('plan_members', 'position_snapshot_name')) {
      const [snapshot] = await runner.query('SELECT id FROM plan_members WHERE position_snapshot_name IS NOT NULL LIMIT 1');
      if (snapshot) throw new Error('已有冻结岗位名称，需保留历史数据后再回退');
      await runner.query('ALTER TABLE plan_members DROP COLUMN position_snapshot_name');
    }
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE p.code=?', [permission]);
    await runner.query('DELETE FROM permissions WHERE code=?', [permission]);
  }
}
