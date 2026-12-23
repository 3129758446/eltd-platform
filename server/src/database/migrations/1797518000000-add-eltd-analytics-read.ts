import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEltdAnalyticsRead1797518000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.query(`INSERT INTO permissions (id,code,name) VALUES (UUID(),'analytics:read','查看授权范围内的培训统计和成员明细')
      ON DUPLICATE KEY UPDATE id=id`);
    await runner.query(`INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
      WHERE r.code='admin' AND p.code='analytics:read' ON DUPLICATE KEY UPDATE role_id=role_id`);
  }

  async down(runner: QueryRunner) {
    await runner.query(`DELETE rp FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE p.code='analytics:read'`);
    await runner.query("DELETE FROM permissions WHERE code='analytics:read'");
  }
}
