import { MigrationInterface, QueryRunner } from 'typeorm';
import { adminIdentity } from '../../auth/admin-identity';
import { createEmployeeLogin } from '../../organization/employee-account';

export class ProvisionEltdEmployeeLogins1797524000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    // 与后台建档和批量导入串行，已有登录凭据直接沿用。
    await runner.query('SELECT id FROM organization_write_lock WHERE id = 1 FOR UPDATE');
    const [conflict] = await runner.query(`SELECT e.id FROM employees e JOIN users u ON u.username = e.employee_no
      WHERE ${adminIdentity} LIMIT 1`);
    if (conflict) throw new Error('已有工号与系统管理员用户名冲突，请先核对登录标识');

    while (true) {
      const employees: { id: string; displayName: string }[] = await runner.query(
        'SELECT id, display_name AS displayName FROM employees WHERE user_id IS NULL ORDER BY id LIMIT 200',
      );
      if (!employees.length) break;
      for (const employee of employees) await createEmployeeLogin(runner.manager, employee);
    }
  }

  async down() {
    // 补发的登录可能已有改密、角色和业务历史，回退时保留用户与关联。
  }
}
