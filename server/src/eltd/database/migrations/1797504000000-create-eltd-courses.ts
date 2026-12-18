import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const state = 'VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin';
const permission = 'resource:course:manage';
const courseCheck = "(status in ('ACTIVE','INACTIVE'))";
const versionCheck = `((version_no >= 1) and (revision >= 1) and (estimated_minutes <= 1440) and (
  ((status = 'DRAFT') and (published_at is null) and (unpublished_at is null) and (content_blocked_at is null))
  or ((status = 'PUBLISHED') and (published_at is not null) and (unpublished_at is null))
  or ((status = 'UNPUBLISHED') and (published_at is not null) and (unpublished_at is not null) and (unpublished_at >= published_at))
))`;
function normalizeCheck(sql: string) {
  return sql.replace(/\\'/g, "'").replace(
    /(?:_(?:utf8mb4|ascii))?('(?:''|[^'])*')|(`[^`]+`)|\s+/g,
    (_match, literal: string | undefined, identifier: string | undefined) => literal ?? identifier?.slice(1, -1) ?? '',
  );
}

async function verifyCourseTable(runner: QueryRunner, table: string, statusDefault: string, check: string, version = false) {
  const columns: { name: string; defaultValue: string | null; type: string; nullable: string; collation: string | null; keyRole: string }[] =
    await runner.query(`SELECT COLUMN_NAME AS name, COLUMN_DEFAULT AS defaultValue, COLUMN_TYPE AS type,
      IS_NULLABLE AS nullable, COLLATION_NAME AS collation, COLUMN_KEY AS keyRole
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`, [table]);
  const byName = new Map(columns.map((column) => [column.name, column]));
  const status = byName.get('status');
  const revision = byName.get('revision');
  const [{ clause } = {}]: { clause?: string }[] = await runner.query(
    `SELECT cc.CHECK_CLAUSE AS clause FROM information_schema.TABLE_CONSTRAINTS tc
      JOIN information_schema.CHECK_CONSTRAINTS cc USING (CONSTRAINT_SCHEMA, CONSTRAINT_NAME)
      WHERE tc.TABLE_SCHEMA = DATABASE() AND tc.TABLE_NAME = ?
        AND tc.CONSTRAINT_TYPE = 'CHECK' AND tc.ENFORCED = 'YES'`, [table],
  );
  if (byName.get('id')?.keyRole !== 'PRI'
    || status?.defaultValue !== statusDefault || status.type !== 'varchar(32)'
    || status.nullable !== 'NO' || status.collation !== 'ascii_bin'
    || (version && (revision?.defaultValue !== '1' || revision.type !== 'int unsigned' || revision.nullable !== 'NO'
      || byName.get('content')?.type !== 'mediumtext'))
    || !clause || normalizeCheck(clause) !== normalizeCheck(check)) {
    throw new Error(`ELTD 表 ${table} 的关键列、默认值或检查约束与迁移契约不一致`);
  }
}

export class CreateEltdCourses1797504000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'courses', 'id,category_id,title,status,created_by', ['id'],
      ['category_id:course_categories:id', 'created_by:users:id'], `
        id ${uuid} PRIMARY KEY,
        category_id ${uuid} NOT NULL,
        title VARCHAR(120) NOT NULL,
        status ${state} NOT NULL DEFAULT 'ACTIVE' CHECK ${courseCheck},
        created_by ${uuid} NOT NULL,
        FOREIGN KEY (category_id) REFERENCES course_categories(id),
        FOREIGN KEY (created_by) REFERENCES users(id),
        KEY ix_courses_category_status (category_id, status, id)
      `);
    await verifyCourseTable(runner, 'courses', 'ACTIVE', courseCheck);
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
        CHECK ${versionCheck},
        UNIQUE KEY uq_course_version_number (course_id, version_no),
        FOREIGN KEY (course_id) REFERENCES courses(id)
      `);
    await verifyCourseTable(runner, 'course_versions', 'DRAFT', versionCheck, true);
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
