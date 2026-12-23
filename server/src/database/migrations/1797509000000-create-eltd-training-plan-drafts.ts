import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const createPermission = 'training:plan:create';

export class CreateEltdTrainingPlanDrafts1797509000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'training_plans',
      'id,name,mode,template_version_id,draft_config,created_by,owner_id,approver_id,mentor_id,start_at,due_at,review_until,status,revision,submitted_revision,activated_at,closed_at',
      ['id'], ['template_version_id:template_versions:id', 'created_by:users:id', 'owner_id:users:id', 'approver_id:users:id', 'mentor_id:users:id'], `
      id ${uuid} PRIMARY KEY,
      name VARCHAR(120) NOT NULL, mode ENUM('QUICK','PHASED') NOT NULL,
      template_version_id ${uuid} NULL, draft_config JSON NOT NULL,
      created_by ${uuid} NOT NULL, owner_id ${uuid} NOT NULL, approver_id ${uuid} NULL, mentor_id ${uuid} NULL,
      start_at DATETIME(3) NULL, due_at DATETIME(3) NULL, review_until DATETIME(3) NULL,
      status ENUM('DRAFT','PENDING','APPROVED','PUBLISHING','PUBLISH_FAILED','ACTIVE','CLOSED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
      revision INT UNSIGNED NOT NULL DEFAULT 1, submitted_revision INT UNSIGNED NULL,
      activated_at DATETIME(3) NULL, closed_at DATETIME(3) NULL,
      CHECK (revision >= 1),
      CHECK (JSON_TYPE(draft_config) = 'OBJECT'),
      CHECK (start_at IS NULL OR due_at IS NULL OR start_at < due_at),
      CHECK (review_until IS NULL OR (due_at IS NOT NULL AND due_at <= review_until)),
      CHECK (status IN ('DRAFT','CANCELLED') OR
        (start_at IS NOT NULL AND due_at IS NOT NULL AND review_until IS NOT NULL AND template_version_id IS NOT NULL)),
      CHECK (mode <> 'QUICK' OR
        (approver_id IS NULL AND mentor_id IS NULL AND submitted_revision IS NULL AND status NOT IN ('PENDING','APPROVED'))),
      CHECK (mode <> 'PHASED' OR status IN ('DRAFT','CANCELLED') OR (approver_id IS NOT NULL AND submitted_revision IS NOT NULL)),
      CHECK (status NOT IN ('ACTIVE','CLOSED') OR (activated_at IS NOT NULL AND due_at IS NOT NULL AND activated_at < due_at)),
      CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL)),
      FOREIGN KEY (template_version_id) REFERENCES template_versions(id),
      FOREIGN KEY (created_by) REFERENCES users(id),
      FOREIGN KEY (owner_id) REFERENCES users(id),
      FOREIGN KEY (approver_id) REFERENCES users(id),
      FOREIGN KEY (mentor_id) REFERENCES users(id),
      KEY ix_plan_owner (owner_id,id), KEY ix_plan_approver (approver_id,status,id),
      KEY ix_plan_due (status,due_at,id), KEY ix_plan_review (status,review_until,id)
    `, 9);
    const [ownerConstraint]: unknown[] = await runner.query(`
      SELECT 1 FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'templates' AND COLUMN_NAME = 'owner_plan_id'
        AND REFERENCED_TABLE_NAME = 'training_plans' AND REFERENCED_COLUMN_NAME = 'id'`);
    if (!ownerConstraint) {
      await runner.query('ALTER TABLE templates ADD CONSTRAINT fk_template_owner_plan FOREIGN KEY (owner_plan_id) REFERENCES training_plans(id)');
    }
    await ensureMigrationTable(runner, 'employee_selection_previews',
      'id,actor_id,plan_id,plan_revision,selection_hash,member_hash,member_count,expires_at,created_at',
      ['id'], ['actor_id:users:id', 'plan_id:training_plans:id'], `
      id ${uuid} PRIMARY KEY, actor_id ${uuid} NOT NULL, plan_id ${uuid} NOT NULL,
      plan_revision INT UNSIGNED NOT NULL CHECK (plan_revision > 0),
      selection_hash BINARY(32) NOT NULL, member_hash BINARY(32) NOT NULL,
      member_count INT UNSIGNED NOT NULL CHECK (member_count BETWEEN 1 AND 1000),
      expires_at DATETIME(3) NOT NULL, created_at DATETIME(3) NOT NULL,
      CHECK (expires_at > created_at),
      FOREIGN KEY (actor_id) REFERENCES users(id), FOREIGN KEY (plan_id) REFERENCES training_plans(id),
      KEY ix_preview_expiry (expires_at,id), KEY ix_preview_plan (plan_id,actor_id,plan_revision)
    `, 3);
    await runner.query('INSERT INTO permissions (id,code,name) VALUES (UUID(),?,?) ON DUPLICATE KEY UPDATE id = id',
      [createPermission, '管理本人培训计划草稿']);
    await runner.query(`INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r
      CROSS JOIN permissions p WHERE r.code = 'admin' AND p.code = ? ON DUPLICATE KEY UPDATE role_id = role_id`, [createPermission]);
  }

  async down(runner: QueryRunner) {
    const [plan] = await runner.query('SELECT id FROM training_plans LIMIT 1');
    if (plan) throw new Error('培训计划已有业务数据，需保留数据后再回退');
    await runner.query('DROP TABLE employee_selection_previews');
    await runner.query('ALTER TABLE templates DROP FOREIGN KEY fk_template_owner_plan');
    await runner.query('DROP TABLE training_plans');
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?', [createPermission]);
    await runner.query('DELETE FROM permissions WHERE code = ?', [createPermission]);
  }
}
