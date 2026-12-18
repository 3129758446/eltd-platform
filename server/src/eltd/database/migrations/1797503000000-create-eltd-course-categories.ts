import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const codes = ['resource:read', 'resource:category:manage'];

export class CreateEltdCourseCategories1797503000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'course_categories', 'id,name,status', ['id', 'name'], [], `
      id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
      name VARCHAR(120) NOT NULL UNIQUE,
      status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status COLLATE utf8mb4_bin IN ('ACTIVE', 'INACTIVE')),
      KEY ix_course_categories_status_name (status, name, id)
    `);
    await runner.query(`INSERT INTO permissions (id, code, name) VALUES
      (UUID(), ?, '查看培训资源'), (UUID(), ?, '维护课程分类')
      ON DUPLICATE KEY UPDATE id = id`, codes);
    await runner.query(`INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'admin' AND p.code IN (?)
      ON DUPLICATE KEY UPDATE role_id = role_id`, [codes]);
  }

  async down(runner: QueryRunner) {
    await runner.query('DROP TABLE IF EXISTS course_categories');
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code IN (?)', [codes]);
    await runner.query('DELETE FROM permissions WHERE code IN (?)', [codes]);
  }
}
