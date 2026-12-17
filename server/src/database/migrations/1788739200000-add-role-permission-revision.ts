import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

// 为角色增加权限缓存版本，并给已有角色生成独立版本。
export class AddRolePermissionRevision1788739200000 implements MigrationInterface {
  name = 'AddRolePermissionRevision1788739200000';

  async up(queryRunner: QueryRunner) {
    if (!(await queryRunner.hasColumn('roles', 'permission_revision'))) {
      await queryRunner.addColumn('roles', new TableColumn({
        name: 'permission_revision',
        type: 'varchar',
        length: '36',
        default: "''",
      }));
    }
    // 只回填空版本，重复执行时保留已生成的值。
    await queryRunner.query("UPDATE roles SET permission_revision = UUID() WHERE permission_revision = ''");
  }

  async down(queryRunner: QueryRunner) {
    if (await queryRunner.hasColumn('roles', 'permission_revision')) {
      await queryRunner.dropColumn('roles', 'permission_revision');
    }
  }
}
