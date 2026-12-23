import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const permissions = [['training:plan:approve', '审批阶段培养计划'], ['practice:review', '审核员工实践成果']];

export class CreateEltdPlanApproval1797510000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'plan_members',
      'id,plan_id,employee_id,dept_snapshot_id,dept_snapshot_name,position_snapshot,mentor_user_id',
      ['id', 'plan_id,employee_id'], ['plan_id:training_plans:id', 'employee_id:employees:id', 'mentor_user_id:users:id'], `
      id ${uuid} PRIMARY KEY, plan_id ${uuid} NOT NULL, employee_id ${uuid} NOT NULL,
      dept_snapshot_id ${uuid} NOT NULL, dept_snapshot_name VARCHAR(120) NOT NULL,
      position_snapshot ${uuid} NULL, mentor_user_id ${uuid} NULL,
      FOREIGN KEY (plan_id) REFERENCES training_plans(id),
      FOREIGN KEY (employee_id) REFERENCES employees(id),
      FOREIGN KEY (mentor_user_id) REFERENCES users(id),
      UNIQUE (plan_id,employee_id), KEY ix_member_dept (plan_id,dept_snapshot_id,id),
      KEY ix_member_employee (employee_id,plan_id), KEY ix_member_mentor (mentor_user_id,plan_id,id)
    `, 0);
    await ensureMigrationTable(runner, 'plan_approvals',
      'id,plan_id,submission_revision,actor_id,action,reason,created_at',
      ['id', 'plan_id,submission_revision,action'], ['plan_id:training_plans:id', 'actor_id:users:id'], `
      id ${uuid} PRIMARY KEY, plan_id ${uuid} NOT NULL, submission_revision INT UNSIGNED NOT NULL,
      actor_id ${uuid} NOT NULL, action ENUM('SUBMIT','APPROVE','REJECT','WITHDRAW') NOT NULL,
      reason VARCHAR(500) NULL, created_at DATETIME(3) NOT NULL,
      CHECK (submission_revision > 0),
      CHECK ((action IN ('SUBMIT','APPROVE') AND reason IS NULL)
        OR (action IN ('REJECT','WITHDRAW') AND reason IS NOT NULL AND CHAR_LENGTH(TRIM(reason)) > 0)),
      FOREIGN KEY (plan_id) REFERENCES training_plans(id), FOREIGN KEY (actor_id) REFERENCES users(id),
      UNIQUE (plan_id,submission_revision,action), KEY ix_approval_time (plan_id,submission_revision,created_at,id)
    `, 2);
    for (const [code, name] of permissions) {
      await runner.query('INSERT INTO permissions (id,code,name) VALUES (UUID(),?,?) ON DUPLICATE KEY UPDATE id = id', [code, name]);
      await runner.query(`INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
        WHERE r.code = 'admin' AND p.code = ? ON DUPLICATE KEY UPDATE role_id = role_id`, [code]);
    }
  }

  async down(runner: QueryRunner) {
    const [approval] = await runner.query('SELECT id FROM plan_approvals LIMIT 1');
    const [member] = await runner.query('SELECT id FROM plan_members LIMIT 1');
    if (approval || member) throw new Error('培训名单或审批已有业务数据，需保留数据后再回退');
    await runner.query('DROP TABLE plan_approvals');
    await runner.query('DROP TABLE plan_members');
    for (const [code] of permissions) {
      await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?', [code]);
      await runner.query('DELETE FROM permissions WHERE code = ?', [code]);
    }
  }
}
