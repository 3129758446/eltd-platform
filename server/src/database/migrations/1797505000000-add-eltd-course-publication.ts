import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const publicationPermission = 'resource:course:publish';
const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';

export class AddEltdCoursePublication1797505000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'audit_logs',
      'id,actor_id,action,resource_type,resource_id,request_id,safe_detail,created_at', ['id'], ['actor_id:users:id'], `
        id ${uuid} PRIMARY KEY,
        actor_id ${uuid} NULL,
        action VARCHAR(64) NOT NULL,
        resource_type VARCHAR(64) NOT NULL,
        resource_id ${uuid} NOT NULL,
        request_id VARCHAR(100) NOT NULL CHECK (CHAR_LENGTH(TRIM(request_id)) > 0),
        safe_detail JSON NOT NULL,
        created_at DATETIME(3) NOT NULL,
        KEY ix_audit_resource (resource_type, resource_id, created_at, id),
        KEY ix_audit_actor (actor_id, created_at, id),
        FOREIGN KEY (actor_id) REFERENCES users(id)
      `);
    const [detail]: { type: string; nullable: string }[] = await runner.query(
      `SELECT DATA_TYPE AS type, IS_NULLABLE AS nullable FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs' AND COLUMN_NAME = 'safe_detail'`,
    );
    if (detail?.type !== 'json' || detail.nullable !== 'NO') {
      throw new Error('ELTD 审计表 safe_detail 必须为非空 JSON');
    }
    await runner.query(
      "INSERT INTO permissions (id, code, name) VALUES (UUID(), ?, '发布与下架课程版本') ON DUPLICATE KEY UPDATE id = id",
      [publicationPermission],
    );
    await runner.query(`INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'admin' AND p.code = ?
      ON DUPLICATE KEY UPDATE role_id = role_id`, [publicationPermission]);
  }

  async down(runner: QueryRunner) {
    const [audit] = await runner.query('SELECT id FROM audit_logs LIMIT 1');
    if (audit) throw new Error('审计表已有业务记录，需要保留记录后再回退此迁移');
    await runner.query('DROP TABLE audit_logs');
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?', [publicationPermission]);
    await runner.query('DELETE FROM permissions WHERE code = ?', [publicationPermission]);
  }
}
