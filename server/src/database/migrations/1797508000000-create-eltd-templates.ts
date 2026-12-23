import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const permissions = [
  ['training:template:read', '查看培养模板'],
  ['training:template:manage', '编辑培养模板'],
  ['training:template:publish', '发布培养模板'],
];

export class CreateEltdTemplates1797508000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'templates', 'id,name,position_id,status,visibility,owner_plan_id',
      ['id', 'owner_plan_id'], ['position_id:positions:id'], `
      id ${uuid} PRIMARY KEY, name VARCHAR(120) NOT NULL,
      position_id ${uuid} NULL, status ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
      visibility ENUM('REUSABLE','PLAN_PRIVATE') NOT NULL DEFAULT 'REUSABLE',
      owner_plan_id ${uuid} NULL UNIQUE,
      CHECK ((visibility = 'REUSABLE' AND owner_plan_id IS NULL) OR
             (visibility = 'PLAN_PRIVATE' AND owner_plan_id IS NOT NULL)),
      FOREIGN KEY (position_id) REFERENCES positions(id)
    `);
    await ensureMigrationTable(runner, 'template_versions',
      'id,template_id,version_no,revision,status,name_snapshot,position_snapshot,description,published_at',
      ['id', 'template_id,version_no'], ['template_id:templates:id', 'position_snapshot:positions:id'], `
      id ${uuid} PRIMARY KEY, template_id ${uuid} NOT NULL,
      version_no INT UNSIGNED NOT NULL CHECK (version_no > 0),
      revision INT UNSIGNED NOT NULL DEFAULT 1 CHECK (revision > 0),
      status ENUM('DRAFT','PUBLISHED') NOT NULL DEFAULT 'DRAFT',
      name_snapshot VARCHAR(120) NOT NULL, position_snapshot ${uuid} NULL,
      description VARCHAR(1000) NOT NULL, published_at DATETIME(3) NULL,
      CHECK ((status = 'DRAFT' AND published_at IS NULL) OR (status = 'PUBLISHED' AND published_at IS NOT NULL)),
      UNIQUE (template_id, version_no),
      FOREIGN KEY (template_id) REFERENCES templates(id),
      FOREIGN KEY (position_snapshot) REFERENCES positions(id)
    `, 3);
    await ensureMigrationTable(runner, 'template_stages', 'id,template_version_id,sort_order,title,suggested_days',
      ['id', 'template_version_id,sort_order'], ['template_version_id:template_versions:id'], `
      id ${uuid} PRIMARY KEY, template_version_id ${uuid} NOT NULL,
      sort_order INT UNSIGNED NOT NULL CHECK (sort_order BETWEEN 1 AND 10),
      title VARCHAR(120) NOT NULL, suggested_days INT UNSIGNED NULL CHECK (suggested_days BETWEEN 1 AND 365),
      UNIQUE (template_version_id, sort_order), FOREIGN KEY (template_version_id) REFERENCES template_versions(id)
    `, 2);
    await ensureMigrationTable(runner, 'template_tasks',
      'id,stage_id,sort_order,type,title,course_version_id,instructions,acceptance_criteria',
      ['id', 'stage_id,sort_order'], ['stage_id:template_stages:id', 'course_version_id:course_versions:id'], `
      id ${uuid} PRIMARY KEY, stage_id ${uuid} NOT NULL, sort_order INT UNSIGNED NOT NULL CHECK (sort_order BETWEEN 1 AND 100),
      type ENUM('READ','PRACTICE') NOT NULL, title VARCHAR(120) NOT NULL,
      course_version_id ${uuid} NULL, instructions VARCHAR(5000) NULL, acceptance_criteria VARCHAR(5000) NULL,
      CHECK ((type = 'READ' AND course_version_id IS NOT NULL AND instructions IS NULL AND acceptance_criteria IS NULL) OR
        (type = 'PRACTICE' AND course_version_id IS NULL AND instructions IS NOT NULL AND acceptance_criteria IS NOT NULL
          AND CHAR_LENGTH(TRIM(instructions)) > 0 AND CHAR_LENGTH(TRIM(acceptance_criteria)) > 0)),
      UNIQUE (stage_id, sort_order), FOREIGN KEY (stage_id) REFERENCES template_stages(id),
      FOREIGN KEY (course_version_id) REFERENCES course_versions(id)
    `, 2);
    for (const [code, name] of permissions) {
      await runner.query('INSERT INTO permissions (id, code, name) VALUES (UUID(), ?, ?) ON DUPLICATE KEY UPDATE id = id', [code, name]);
      await runner.query(`INSERT INTO role_permissions (role_id, permission_id)
        SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'admin' AND p.code = ?
        ON DUPLICATE KEY UPDATE role_id = role_id`, [code]);
    }
  }

  async down(runner: QueryRunner) {
    const [existing] = await runner.query('SELECT id FROM templates LIMIT 1');
    if (existing) throw new Error('培养模板已有业务数据，需保留数据后再回退');
    for (const table of ['template_tasks', 'template_stages', 'template_versions', 'templates']) {
      await runner.query(`DROP TABLE IF EXISTS ${table}`);
    }
    for (const [code] of permissions) {
      await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?', [code]);
      await runner.query('DELETE FROM permissions WHERE code = ?', [code]);
    }
  }
}
