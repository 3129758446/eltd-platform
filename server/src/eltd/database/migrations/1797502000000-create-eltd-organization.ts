import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const status = "VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status COLLATE utf8mb4_bin IN ('ACTIVE', 'INACTIVE'))";

export class CreateEltdOrganization1797502000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'departments', 'id,parent_id,name,status', ['id'], ['parent_id:departments:id'], `
      id ${uuid} PRIMARY KEY, parent_id ${uuid} NULL, name VARCHAR(120) NOT NULL, status ${status},
      KEY ix_departments_parent (parent_id, status, id),
      FOREIGN KEY (parent_id) REFERENCES departments(id)
    `);
    await ensureMigrationTable(runner, 'positions', 'id,code,name,status', ['id', 'code'], [], `
      id ${uuid} PRIMARY KEY, code VARCHAR(64) NOT NULL UNIQUE, name VARCHAR(120) NOT NULL, status ${status}
    `);
    await ensureMigrationTable(runner, 'employees', 'id,employee_no,display_name,user_id,dept_id,position_id,status,created_at',
      ['id', 'employee_no', 'user_id'], ['user_id:users:id', 'dept_id:departments:id', 'position_id:positions:id'], `
      id ${uuid} PRIMARY KEY, employee_no VARCHAR(64) NOT NULL UNIQUE, display_name VARCHAR(120) NOT NULL,
      user_id ${uuid} NULL UNIQUE, dept_id ${uuid} NOT NULL, position_id ${uuid} NOT NULL, status ${status},
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      KEY ix_employees_dept (dept_id, status, id), KEY ix_employees_position (position_id, status, id),
      FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (dept_id) REFERENCES departments(id),
      FOREIGN KEY (position_id) REFERENCES positions(id)
    `);
    await ensureMigrationTable(runner, 'role_scopes', 'id,user_role_id,scope_type,department_id,scope_key',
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
    await ensureMigrationTable(runner, 'organization_write_lock', 'id', ['id'], [], 'id TINYINT PRIMARY KEY CHECK (id = 1)');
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

  async down(runner: QueryRunner) {
    for (const table of ['organization_write_lock', 'role_scopes', 'employees', 'positions', 'departments']) {
      await runner.query(`DROP TABLE ${table}`);
    }
    const codes = "('org:read','org:manage','employee:read','employee:manage','employee:bind','system:users','system:roles')";
    await runner.query(`DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code IN ${codes}`);
    await runner.query(`DELETE FROM permissions WHERE code IN ${codes}`);
  }
}
