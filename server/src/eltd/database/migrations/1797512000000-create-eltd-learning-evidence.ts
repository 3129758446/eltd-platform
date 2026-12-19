import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const permission = 'training:plan:close';

export class CreateEltdLearningEvidence1797512000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'practice_submissions', 'id,task_id,attempt_no,content,attachment_id,submitted_at',
      ['id', 'task_id,attempt_no'], ['task_id:learning_tasks:id', 'attachment_id:files:id'], `
      id ${uuid} PRIMARY KEY, task_id ${uuid} NOT NULL, attempt_no INT UNSIGNED NOT NULL CHECK (attempt_no > 0),
      content TEXT NOT NULL CHECK (CHAR_LENGTH(TRIM(content)) BETWEEN 1 AND 10000),
      attachment_id ${uuid} NULL, submitted_at DATETIME(3) NOT NULL,
      UNIQUE (task_id, attempt_no), KEY ix_submission_attachment (attachment_id),
      FOREIGN KEY (task_id) REFERENCES learning_tasks(id), FOREIGN KEY (attachment_id) REFERENCES files(id)
    `, 2);
    await ensureMigrationTable(runner, 'practice_reviews', 'id,submission_id,reviewer_id,decision,reason,reviewed_at',
      ['id', 'submission_id'], ['submission_id:practice_submissions:id', 'reviewer_id:users:id'], `
      id ${uuid} PRIMARY KEY, submission_id ${uuid} NOT NULL UNIQUE, reviewer_id ${uuid} NOT NULL,
      decision ENUM('APPROVE','RETURN') NOT NULL, reason VARCHAR(500) NULL, reviewed_at DATETIME(3) NOT NULL,
      CHECK (decision <> 'RETURN' OR (reason IS NOT NULL AND CHAR_LENGTH(TRIM(reason)) > 0)),
      FOREIGN KEY (submission_id) REFERENCES practice_submissions(id), FOREIGN KEY (reviewer_id) REFERENCES users(id)
    `);
    await ensureMigrationTable(runner, 'training_results', 'id,instance_id,outcome,recorded_at,evidence_summary',
      ['id', 'instance_id'], ['instance_id:learning_instances:id'], `
      id ${uuid} PRIMARY KEY, instance_id ${uuid} NOT NULL UNIQUE,
      outcome ENUM('GRADUATED','NOT_GRADUATED') NOT NULL, recorded_at DATETIME(3) NOT NULL,
      evidence_summary JSON NOT NULL CHECK (JSON_TYPE(evidence_summary) = 'OBJECT'),
      FOREIGN KEY (instance_id) REFERENCES learning_instances(id)
    `);
    await runner.query('INSERT INTO permissions (id,code,name) VALUES (UUID(),?,?) ON DUPLICATE KEY UPDATE id=id', [permission, '关闭培训计划']);
    await runner.query(`INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
      WHERE r.code='admin' AND p.code=? ON DUPLICATE KEY UPDATE role_id=role_id`, [permission]);
  }

  async down(runner: QueryRunner) {
    for (const table of ['training_results', 'practice_reviews', 'practice_submissions']) {
      const [record] = await runner.query(`SELECT id FROM ${table} LIMIT 1`);
      if (record) throw new Error('学习证据已有业务数据，需保留数据后再回退');
    }
    for (const table of ['training_results', 'practice_reviews', 'practice_submissions']) await runner.query(`DROP TABLE ${table}`);
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?', [permission]);
    await runner.query('DELETE FROM permissions WHERE code = ?', [permission]);
  }
}
