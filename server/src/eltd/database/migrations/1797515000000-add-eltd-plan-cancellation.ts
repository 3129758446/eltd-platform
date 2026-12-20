import { MigrationInterface, QueryRunner } from 'typeorm';

const permission = 'training:plan:cancel';

export class AddEltdPlanCancellation1797515000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    if (!await runner.hasColumn('training_plans', 'cancelled_from_status')) {
      await runner.query(`ALTER TABLE training_plans
        ADD COLUMN cancelled_from_status ENUM('DRAFT','PENDING','APPROVED','PUBLISH_FAILED') NULL,
        ADD COLUMN cancellation_reason VARCHAR(500) NULL,
        ADD CONSTRAINT ck_plan_cancellation CHECK (
          (cancelled_from_status IS NULL AND cancellation_reason IS NULL)
          OR (status = 'CANCELLED' AND cancelled_from_status IS NOT NULL
            AND cancellation_reason IS NOT NULL AND CHAR_LENGTH(TRIM(cancellation_reason)) > 0))`);
    }
    await runner.query('INSERT INTO permissions (id,code,name) VALUES (UUID(),?,?) ON DUPLICATE KEY UPDATE id=id',
      [permission, '取消未发布或下发失败的培训计划']);
    await runner.query(`INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
      WHERE r.code='admin' AND p.code=? ON DUPLICATE KEY UPDATE role_id=role_id`, [permission]);
  }

  async down(runner: QueryRunner) {
    if (await runner.hasColumn('training_plans', 'cancelled_from_status')) {
      const [cancelled] = await runner.query('SELECT id FROM training_plans WHERE cancelled_from_status IS NOT NULL LIMIT 1');
      if (cancelled) throw new Error('已有计划取消记录，需保留业务数据后再回退');
      await runner.query(`ALTER TABLE training_plans DROP CHECK ck_plan_cancellation,
        DROP COLUMN cancelled_from_status, DROP COLUMN cancellation_reason`);
    }
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE p.code=?', [permission]);
    await runner.query('DELETE FROM permissions WHERE code=?', [permission]);
  }
}
