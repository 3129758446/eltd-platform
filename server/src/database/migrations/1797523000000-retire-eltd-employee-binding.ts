import { MigrationInterface, QueryRunner } from 'typeorm';

export class RetireEltdEmployeeBinding1797523000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
      WHERE p.code = 'employee:bind'`);
    await runner.query("DELETE FROM permissions WHERE code = 'employee:bind'");
  }

  async down(runner: QueryRunner) {
    await runner.query(`INSERT INTO permissions (id, code, name) VALUES (UUID(), 'employee:bind', '绑定员工账号')
      ON DUPLICATE KEY UPDATE id = id`);
    await runner.query(`INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'admin' AND p.code = 'employee:bind'
      ON DUPLICATE KEY UPDATE role_id = role_id`);
  }
}
