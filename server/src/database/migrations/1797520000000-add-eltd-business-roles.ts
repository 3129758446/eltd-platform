import { MigrationInterface, QueryRunner } from 'typeorm';

// 迁移固定当期角色定义，避免未来调整运行时角色时改变历史迁移结果。
const roles = [
  ['eltd:training-hr', '培训管理员（HR）', ['training:plan:create', 'training:plan:publish',
    'training:plan:direct-publish', 'training:plan:close', 'training:plan:cancel', 'analytics:read']],
  ['eltd:department-lead', '部门负责人', ['training:plan:approve', 'analytics:read']],
  ['eltd:mentor', '导师', ['practice:review']],
  ['eltd:employee', '员工', []],
] as const;
const roleCodes = roles.map(([code]) => code);

export class AddEltdBusinessRoles1797520000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    const existing: { code: string }[] = await runner.query('SELECT code FROM roles WHERE code IN (?)', [roleCodes]);
    if (existing.length) {
      throw new Error('预置角色编码与现有自定义角色冲突：' + existing.map(({ code }) => code).join(', '));
    }
    await runner.query("INSERT INTO roles (id,code,name) VALUES (UUID(),'admin','系统管理员') ON DUPLICATE KEY UPDATE id=id");
    await runner.query("INSERT INTO permissions (id,code,name) VALUES (UUID(),'workspace:admin','进入管理端') ON DUPLICATE KEY UPDATE id=id");
    // 首个管理员可委派当前版本的权限，角色定义与个人账号初始化分开执行。
    await runner.query(`INSERT INTO role_permissions (role_id,permission_id)
      SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code='admin'
      ON DUPLICATE KEY UPDATE role_id=role_id`);
    for (const [code, name, permissions] of roles) {
      await runner.query('INSERT INTO roles (id,code,name) VALUES (UUID(),?,?)', [code, name]);
      if (!permissions.length) continue;
      const result: { affectedRows: number } = await runner.query(`INSERT INTO role_permissions (role_id,permission_id)
        SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code=? AND p.code IN (?)`, [code, permissions]);
      if (result.affectedRows !== permissions.length) throw new Error('预置角色缺少权限：' + code);
    }
  }

  async down(runner: QueryRunner) {
    const [assigned] = await runner.query(`SELECT ur.id FROM user_roles ur JOIN roles r ON r.id=ur.role_id
      WHERE r.code IN (?) LIMIT 1`, [roleCodes]);
    if (assigned) throw new Error('预置角色已授予账号，需先解除授权后再回退');
    await runner.query(`DELETE rp FROM role_permissions rp JOIN roles r ON r.id=rp.role_id
      WHERE r.code IN (?)`, [roleCodes]);
    await runner.query('DELETE FROM roles WHERE code IN (?)', [roleCodes]);
  }
}
