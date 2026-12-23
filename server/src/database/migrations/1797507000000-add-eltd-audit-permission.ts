import { MigrationInterface, QueryRunner } from 'typeorm';

const permission = 'system:audit:read';

export class AddEltdAuditPermission1797507000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(
      "INSERT INTO permissions (id, code, name) VALUES (UUID(), ?, '查看审计记录') ON DUPLICATE KEY UPDATE id = id", [permission],
    );
    await runner.query(`INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'admin' AND p.code = ?
      ON DUPLICATE KEY UPDATE role_id = role_id`, [permission]);
  }

  async down(runner: QueryRunner) {
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?', [permission]);
    await runner.query('DELETE FROM permissions WHERE code = ?', [permission]);
  }
}
