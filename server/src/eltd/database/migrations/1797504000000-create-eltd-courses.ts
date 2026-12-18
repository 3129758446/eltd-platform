import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const state = 'VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin';
const permission = 'resource:course:manage';

export class CreateEltdCourses1797504000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'courses', 'id,category_id,title,status,created_by', ['id'],
      ['category_id:course_categories:id', 'created_by:users:id'], `
        id ${uuid} PRIMARY KEY,
        category_id ${uuid} NOT NULL,
        title VARCHAR(120) NOT NULL,
        status ${state} NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
        created_by ${uuid} NOT NULL,
        FOREIGN KEY (category_id) REFERENCES course_categories(id),
        FOREIGN KEY (created_by) REFERENCES users(id),
        KEY ix_courses_category_status (category_id, status, id)
      `);
    await ensureMigrationTable(runner, 'course_versions',
      'id,course_id,version_no,revision,title,summary,content,estimated_minutes,status,published_at,unpublished_at,content_blocked_at',
      ['id', 'course_id,version_no'], ['course_id:courses:id'], `
        id ${uuid} PRIMARY KEY,
        course_id ${uuid} NOT NULL,
        version_no INT UNSIGNED NOT NULL,
        revision INT UNSIGNED NOT NULL DEFAULT 1,
        title VARCHAR(120) NOT NULL,
        summary VARCHAR(1000) NOT NULL,
        content MEDIUMTEXT NOT NULL,
        estimated_minutes SMALLINT UNSIGNED NOT NULL,
        status ${state} NOT NULL DEFAULT 'DRAFT',
        published_at DATETIME(3) NULL,
        unpublished_at DATETIME(3) NULL,
        content_blocked_at DATETIME(3) NULL,
        CHECK (version_no >= 1 AND revision >= 1 AND estimated_minutes <= 1440 AND (
          (status = 'DRAFT' AND published_at IS NULL AND unpublished_at IS NULL AND content_blocked_at IS NULL)
          OR (status = 'PUBLISHED' AND published_at IS NOT NULL AND unpublished_at IS NULL)
          OR (status = 'UNPUBLISHED' AND published_at IS NOT NULL AND unpublished_at IS NOT NULL AND unpublished_at >= published_at)
        )),
        UNIQUE KEY uq_course_version_number (course_id, version_no),
        FOREIGN KEY (course_id) REFERENCES courses(id)
      `);
    await runner.query(
      "INSERT INTO permissions (id, code, name) VALUES (UUID(), ?, '维护课程与版本草稿') ON DUPLICATE KEY UPDATE id = id",
      [permission],
    );
    await runner.query(`INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'admin' AND p.code = ?
      ON DUPLICATE KEY UPDATE role_id = role_id`, [permission]);
  }

  async down(runner: QueryRunner) {
    await runner.query('DROP TABLE IF EXISTS course_versions');
    await runner.query('DROP TABLE IF EXISTS courses');
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?', [permission]);
    await runner.query('DELETE FROM permissions WHERE code = ?', [permission]);
  }
}
