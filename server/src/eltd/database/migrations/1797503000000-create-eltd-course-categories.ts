import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const codes = ['resource:read', 'resource:category:manage'];
const statusCheck = "status collate utf8mb4_bin in ('ACTIVE', 'INACTIVE')";
const normalizeCheck = (value: string) => value.replace(/[\\`\s()]/g, '').replaceAll("_utf8mb4'", "'");

export class CreateEltdCourseCategories1797503000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'course_categories', 'id,name,status', ['id', 'name'], [], `
      id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
      name VARCHAR(120) NOT NULL UNIQUE,
      status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (${statusCheck}),
      KEY ix_course_categories_status_name (status, name, id)
    `);
    await this.verifyCategoryTable(runner);
    await runner.query(`INSERT INTO permissions (id, code, name) VALUES
      (UUID(), ?, '查看培训资源'), (UUID(), ?, '维护课程分类')
      ON DUPLICATE KEY UPDATE id = id`, codes);
    await runner.query(`INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'admin' AND p.code IN (?)
      ON DUPLICATE KEY UPDATE role_id = role_id`, [codes]);
  }

  private async verifyCategoryTable(runner: QueryRunner) {
    const columns: { name: string; type: string; defaultValue: string | null; nullable: string; collation: string; indexRole: string }[] =
      await runner.query(`SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, COLUMN_DEFAULT AS defaultValue,
        IS_NULLABLE AS nullable, COLLATION_NAME AS collation, COLUMN_KEY AS indexRole
        FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'course_categories'
        ORDER BY ORDINAL_POSITION`);
    const [check]: { clause: string }[] = await runner.query(
      `SELECT cc.CHECK_CLAUSE AS clause FROM information_schema.TABLE_CONSTRAINTS tc
       JOIN information_schema.CHECK_CONSTRAINTS cc USING (CONSTRAINT_SCHEMA, CONSTRAINT_NAME)
       WHERE tc.TABLE_SCHEMA = DATABASE() AND tc.TABLE_NAME = 'course_categories'
         AND tc.CONSTRAINT_TYPE = 'CHECK' AND tc.ENFORCED = 'YES'`,
    );
    const expected = [
      ['id', 'char(36)', null, 'NO', 'ascii_bin'],
      ['name', 'varchar(120)', null, 'NO', 'utf8mb4_0900_ai_ci'],
      ['status', 'varchar(32)', 'ACTIVE', 'NO', 'utf8mb4_0900_ai_ci'],
    ];
    const actual = columns.map(({ name, type, defaultValue, nullable, collation }) =>
      [name, type, defaultValue, nullable, collation]);
    if (JSON.stringify(actual) !== JSON.stringify(expected)
      || columns[0]?.indexRole !== 'PRI'
      || !check
      || normalizeCheck(check.clause) !== normalizeCheck(statusCheck)) {
      throw new Error('ELTD 课程分类表的列定义、默认值或状态约束与迁移契约不一致');
    }
  }

  async down(runner: QueryRunner) {
    await runner.query('DROP TABLE IF EXISTS course_categories');
    await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code IN (?)', [codes]);
    await runner.query('DELETE FROM permissions WHERE code IN (?)', [codes]);
  }
}
