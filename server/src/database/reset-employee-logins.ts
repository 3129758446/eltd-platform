// 受控重置员工工号登录凭据的脚本入口，与业务账号维护共用重置逻辑。
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { adminIdentity } from '../auth/admin-identity';
import { recordAudit } from '../common/audit';
import { resetEmployeeLogin } from '../organization/employee-account';
import { OrganizationAccess } from '../organization/organization-access';
import { createEltdDataSource, loadEltdEnv } from './config';

// 检查运行环境与执行参数，按员工记录处理默认凭据和会话撤销。
async function main() {
  loadEltdEnv();
  const local = ['localhost', '127.0.0.1', '::1'].includes(process.env.ELTD_MYSQL_HOST?.trim() ?? '');
  if (!local || process.env.NODE_ENV === 'production') throw new Error('员工密码批量重置仅支持本地开发库');
  if (!process.argv.includes('--apply')) throw new Error('使用 --apply 执行重置，操作会使员工旧会话失效');
  const source = await createEltdDataSource().initialize();
  try {
    if (await source.showMigrations()) throw new Error('请先执行 ELTD 数据库迁移');
    const result = await source.transaction(async (tx) => {
      await tx.query('SELECT id FROM organization_write_lock WHERE id = 1 FOR UPDATE');
      const [admin]: { id: string }[] = await tx.query(`SELECT u.id FROM users u
        WHERE u.status = 'ACTIVE' AND ${adminIdentity} ORDER BY u.username LIMIT 1`);
      if (!admin) throw new Error('本地库缺少在用系统管理员');
      const [reserved] = await tx.query(`SELECT e.id FROM employees e JOIN users u ON u.username = e.employee_no
        WHERE ${adminIdentity} LIMIT 1`);
      const [linkedAdmin] = await tx.query(`SELECT e.id FROM employees e
        JOIN user_roles ur ON ur.user_id = e.user_id JOIN roles r ON r.id = ur.role_id
        WHERE r.code = 'admin' LIMIT 1`);
      if (reserved || linkedAdmin) throw new Error('存在与管理员冲突的员工档案，请先修正，批次未执行');
      const employees: { id: string; displayName: string; userId: string | null }[] = await tx.query(
        'SELECT id, display_name AS displayName, user_id AS userId FROM employees ORDER BY id',
      );
      let provisioned = 0;
      for (const employee of employees) {
        await resetEmployeeLogin(tx, employee);
        if (!employee.userId) provisioned++;
      }
      const counts = { total: employees.length, provisioned, reset: employees.length - provisioned };
      const requestId = randomUUID();
      await recordAudit(new OrganizationAccess(tx, admin.id), requestId, 'RESET_EMPLOYEE_LOGINS', 'EMPLOYEE', requestId, counts);
      return counts;
    });
    console.log(`已处理 ${result.total} 名员工，重置 ${result.reset} 个既有登录，新开通 ${result.provisioned} 个登录。`);
  } finally {
    await source.destroy();
  }
}

void main().catch((error: unknown) => {
  // 不输出查询参数或凭据。
  const detail = typeof error === 'object' && error && 'code' in error ? error.code :
    error instanceof Error ? error.message : '未知错误';
  console.error('重置员工登录失败', detail);
  process.exitCode = 1;
});
