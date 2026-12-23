import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';

export class AddEltdResultExport1797519000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'result_export_employees', 'job_id,employee_id', ['job_id,employee_id'],
      ['job_id:async_jobs:id', 'employee_id:employees:id'], `job_id ${uuid} NOT NULL, employee_id ${uuid} NOT NULL,
      PRIMARY KEY(job_id,employee_id), FOREIGN KEY(job_id) REFERENCES async_jobs(id), FOREIGN KEY(employee_id) REFERENCES employees(id)`, 0);
    await runner.query(`INSERT INTO permissions (id,code,name) VALUES
      (UUID(),'analytics:export','导出授权范围内的培训结果'),(UUID(),'analytics:export:manage','查看授权范围内的他人导出结果')
      ON DUPLICATE KEY UPDATE id=id`);
    await runner.query(`INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
      WHERE r.code='admin' AND p.code IN ('analytics:export','analytics:export:manage') ON DUPLICATE KEY UPDATE role_id=role_id`);
  }

  async down(runner: QueryRunner) {
    const [job] = await runner.query("SELECT id FROM async_jobs WHERE type='RESULT_EXPORT' LIMIT 1");
    if (job) throw new Error('已有结果导出作业，需保留作业及文件后再回退');
    await runner.query('DROP TABLE result_export_employees');
    await runner.query("DELETE rp FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE p.code IN ('analytics:export','analytics:export:manage')");
    await runner.query("DELETE FROM permissions WHERE code IN ('analytics:export','analytics:export:manage')");
  }
}
