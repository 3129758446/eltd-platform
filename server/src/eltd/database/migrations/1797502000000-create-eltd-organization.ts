import { MigrationInterface, QueryRunner } from 'typeorm';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const options = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci';
const status = "VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status COLLATE utf8mb4_bin IN ('ACTIVE', 'INACTIVE'))";

export class CreateEltdOrganization1797502000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await this.createTable(runner, 'departments', 'id,parent_id,name,status', ['id'], ['parent_id:departments:id'], `
      id ${uuid} PRIMARY KEY, parent_id ${uuid} NULL, name VARCHAR(120) NOT NULL, status ${status},
      KEY ix_departments_parent (parent_id, status, id),
      FOREIGN KEY (parent_id) REFERENCES departments(id)
    `);
    await this.createTable(runner, 'positions', 'id,code,name,status', ['id', 'code'], [], `
      id ${uuid} PRIMARY KEY, code VARCHAR(64) NOT NULL UNIQUE, name VARCHAR(120) NOT NULL, status ${status}
    `);
    await this.createTable(runner, 'employees', 'id,employee_no,display_name,user_id,dept_id,position_id,status,created_at',
      ['id', 'employee_no', 'user_id'], ['user_id:users:id', 'dept_id:departments:id', 'position_id:positions:id'], `
      id ${uuid} PRIMARY KEY, employee_no VARCHAR(64) NOT NULL UNIQUE, display_name VARCHAR(120) NOT NULL,
      user_id ${uuid} NULL UNIQUE, dept_id ${uuid} NOT NULL, position_id ${uuid} NOT NULL, status ${status},
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      KEY ix_employees_dept (dept_id, status, id), KEY ix_employees_position (position_id, status, id),
      FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (dept_id) REFERENCES departments(id),
      FOREIGN KEY (position_id) REFERENCES positions(id)
    `);
    await this.createTable(runner, 'role_scopes', 'id,user_role_id,scope_type,department_id,scope_key',
      ['id', 'user_role_id,scope_key'], ['user_role_id:user_roles:id', 'department_id:departments:id'], `
      id ${uuid} PRIMARY KEY, user_role_id ${uuid} NOT NULL,
      scope_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, department_id ${uuid} NULL,
      scope_key VARCHAR(70) CHARACTER SET ascii COLLATE ascii_bin
        GENERATED ALWAYS AS (CONCAT(scope_type, ':', COALESCE(department_id, ''))) STORED,
      CHECK ((scope_type = 'ALL' AND department_id IS NULL)
        OR (scope_type IN ('DEPARTMENT', 'DEPARTMENT_TREE') AND department_id IS NOT NULL)),
      UNIQUE KEY uq_role_scope (user_role_id, scope_key),
      FOREIGN KEY (user_role_id) REFERENCES user_roles(id) ON DELETE CASCADE,
      FOREIGN KEY (department_id) REFERENCES departments(id)
    `);
    await this.createTable(runner, 'organization_write_lock', 'id', ['id'], [], 'id TINYINT PRIMARY KEY CHECK (id = 1)');
    await runner.query('INSERT INTO organization_write_lock (id) VALUES (1) ON DUPLICATE KEY UPDATE id = id');
    await runner.query(`INSERT INTO permissions (id, code, name) VALUES
      (UUID(), 'org:read', '读取组织'), (UUID(), 'org:manage', '维护部门与岗位'),
      (UUID(), 'employee:read', '查看员工'), (UUID(), 'employee:manage', '维护员工'),
      (UUID(), 'employee:bind', '绑定员工账号'), (UUID(), 'system:users', '管理账号'),
      (UUID(), 'system:roles', '管理角色和授权')
      ON DUPLICATE KEY UPDATE id = id`);
    await runner.query(`INSERT INTO role_permissions (role_id, permission_id)
      SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
      WHERE r.code = 'admin' AND p.code IN (
        'org:read','org:manage','employee:read','employee:manage','employee:bind','system:users','system:roles'
      ) ON DUPLICATE KEY UPDATE role_id = role_id`);
    await runner.query(`INSERT INTO role_scopes (id, user_role_id, scope_type)
      SELECT UUID(), ur.id, 'ALL' FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE r.code = 'admin' AND NOT EXISTS (
        SELECT 1 FROM role_scopes s WHERE s.user_role_id = ur.id AND s.scope_key = 'ALL:'
      )`);
  }

  private async createTable(runner: QueryRunner, name: string, columnNames: string, uniqueKeys: string[], foreignKeys: string[], definition: string) {
    // MySQL 的建表语句单独提交。重跑时核对先前已创建的表，再执行剩余步骤。
    const columns: { name: string; extra: string }[] = await runner.query(
      `SELECT COLUMN_NAME AS name, EXTRA AS extra FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`, [name],
    );
    if (!columns.length) {
      await runner.query(`CREATE TABLE ${name} (${definition}) ${options}`);
      return;
    }
    const uniques: { keyColumns: string }[] = await runner.query(
      `SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS keyColumns FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND NON_UNIQUE = 0 GROUP BY INDEX_NAME`, [name],
    );
    const relations: { signature: string }[] = await runner.query(
      `SELECT CONCAT(COLUMN_NAME, ':', REFERENCED_TABLE_NAME, ':', REFERENCED_COLUMN_NAME) AS signature
       FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
       AND REFERENCED_TABLE_SCHEMA = DATABASE()`, [name],
    );
    const [check]: { total: number }[] = await runner.query(
      `SELECT COUNT(*) AS total FROM information_schema.TABLE_CONSTRAINTS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_TYPE = 'CHECK' AND ENFORCED = 'YES'`, [name],
    );
    if (columns.map(({ name }) => name).join(',') !== columnNames
      || uniques.map(({ keyColumns }) => keyColumns).sort().join('|') !== [...uniqueKeys].sort().join('|')
      || relations.map(({ signature }) => signature).sort().join('|') !== [...foreignKeys].sort().join('|')
      || Number(check.total) !== 1
      || (name === 'role_scopes' && columns.find(({ name }) => name === 'scope_key')?.extra !== 'STORED GENERATED')) {
      throw new Error(`ELTD 组织迁移发现既有表 ${name} 与本阶段契约不一致，需要先核对表结构`);
    }
  }

  async down(runner: QueryRunner) {
    for (const table of ['organization_write_lock', 'role_scopes', 'employees', 'positions', 'departments']) {
      await runner.query(`DROP TABLE ${table}`);
    }
    const codes = "('org:read','org:manage','employee:read','employee:manage','employee:bind','system:users','system:roles')";
    await runner.query(`DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code IN ${codes}`);
    await runner.query(`DELETE FROM permissions WHERE code IN ${codes}`);
  }
}
