import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const permissions = [['training:plan:publish', '下发已批准的阶段培养计划'], ['training:plan:direct-publish', '直接下发快速培训计划']];

export class CreateEltdPublishJobs1797511000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'learning_instances', 'id,plan_member_id,status,completed_count,total_count,completed_at',
      ['id', 'plan_member_id'], ['plan_member_id:plan_members:id'], `
      id ${uuid} PRIMARY KEY, plan_member_id ${uuid} NOT NULL UNIQUE,
      status ENUM('IN_PROGRESS','COMPLETED') NOT NULL DEFAULT 'IN_PROGRESS',
      completed_count INT UNSIGNED NOT NULL DEFAULT 0, total_count INT UNSIGNED NOT NULL, completed_at DATETIME(3) NULL,
      CHECK (total_count >= 1 AND completed_count <= total_count),
      CHECK ((status = 'COMPLETED' AND completed_at IS NOT NULL AND completed_count = total_count)
          OR (status = 'IN_PROGRESS' AND completed_at IS NULL AND completed_count < total_count)),
      FOREIGN KEY (plan_member_id) REFERENCES plan_members(id)
    `, 2);
    await ensureMigrationTable(runner, 'learning_tasks', 'id,instance_id,template_task_id,stage_order,task_order,status,revision,completed_at',
      ['id', 'instance_id,template_task_id'], ['instance_id:learning_instances:id', 'template_task_id:template_tasks:id'], `
      id ${uuid} PRIMARY KEY, instance_id ${uuid} NOT NULL, template_task_id ${uuid} NOT NULL,
      stage_order INT UNSIGNED NOT NULL, task_order INT UNSIGNED NOT NULL,
      status ENUM('LOCKED','READY','IN_PROGRESS','SUBMITTED','REWORK','DONE') NOT NULL, revision INT UNSIGNED NOT NULL DEFAULT 1,
      completed_at DATETIME(3) NULL,
      CHECK (stage_order BETWEEN 1 AND 10 AND task_order BETWEEN 1 AND 100 AND revision >= 1),
      CHECK ((status = 'DONE') = (completed_at IS NOT NULL)),
      UNIQUE (instance_id,template_task_id), KEY ix_learning_stage (instance_id,stage_order,status,id),
      FOREIGN KEY (instance_id) REFERENCES learning_instances(id), FOREIGN KEY (template_task_id) REFERENCES template_tasks(id)
    `, 2);
    await ensureMigrationTable(runner, 'async_jobs',
      'id,type,business_key,requester_id,plan_id,input_json,input_file_id,result_file_id,error_file_id,status,attempt,expected_count,success_count,failed_count,next_dispatch_at,started_at,finished_at,last_error_code,created_at',
      ['id', 'type,business_key'], ['requester_id:users:id', 'plan_id:training_plans:id', 'input_file_id:files:id', 'result_file_id:files:id', 'error_file_id:files:id'], `
      id ${uuid} PRIMARY KEY, type ENUM('PLAN_PUBLISH','EMPLOYEE_IMPORT','RESULT_EXPORT') NOT NULL,
      business_key VARCHAR(160) NOT NULL, requester_id ${uuid} NOT NULL, plan_id ${uuid} NULL, input_json JSON NOT NULL,
      input_file_id ${uuid} NULL, result_file_id ${uuid} NULL, error_file_id ${uuid} NULL,
      status ENUM('QUEUED','RETRY_PENDING','RUNNING','SUCCEEDED','PARTIAL_SUCCESS','FAILED') NOT NULL DEFAULT 'QUEUED',
      attempt INT UNSIGNED NOT NULL DEFAULT 1, expected_count INT UNSIGNED NULL,
      success_count INT UNSIGNED NOT NULL DEFAULT 0, failed_count INT UNSIGNED NOT NULL DEFAULT 0,
      next_dispatch_at DATETIME(3) NULL, started_at DATETIME(3) NULL, finished_at DATETIME(3) NULL,
      last_error_code VARCHAR(80) NULL, created_at DATETIME(3) NOT NULL,
      CHECK ((type = 'PLAN_PUBLISH' AND plan_id IS NOT NULL) OR (type <> 'PLAN_PUBLISH' AND plan_id IS NULL)),
      CHECK (attempt >= 1 AND JSON_TYPE(input_json) = 'OBJECT'),
      CHECK (status <> 'PARTIAL_SUCCESS' OR type = 'EMPLOYEE_IMPORT'),
      CHECK ((status IN ('SUCCEEDED','PARTIAL_SUCCESS','FAILED')) = (finished_at IS NOT NULL)),
      CHECK (status <> 'FAILED' OR last_error_code IS NOT NULL),
      CHECK (expected_count IS NULL OR success_count + failed_count <= expected_count),
      UNIQUE (type,business_key), KEY ix_jobs_dispatch (status,next_dispatch_at,id), KEY ix_jobs_requester (requester_id,created_at,id),
      FOREIGN KEY (requester_id) REFERENCES users(id), FOREIGN KEY (plan_id) REFERENCES training_plans(id),
      FOREIGN KEY (input_file_id) REFERENCES files(id), FOREIGN KEY (result_file_id) REFERENCES files(id), FOREIGN KEY (error_file_id) REFERENCES files(id)
    `, 6);
    await ensureMigrationTable(runner, 'job_items', 'id,job_id,item_key,status,error_code,updated_at',
      ['id', 'job_id,item_key'], ['job_id:async_jobs:id'], `
      id ${uuid} PRIMARY KEY, job_id ${uuid} NOT NULL, item_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      status ENUM('SUCCEEDED','FAILED') NOT NULL, error_code VARCHAR(80) NULL, updated_at DATETIME(3) NOT NULL,
      CHECK ((status = 'FAILED') = (error_code IS NOT NULL)),
      UNIQUE (job_id,item_key), KEY ix_job_item_status (job_id,status,id), FOREIGN KEY (job_id) REFERENCES async_jobs(id)
    `);
    await ensureMigrationTable(runner, 'idempotency_records',
      'id,actor_id,command,resource_key,idempotency_key,payload_hash,response_ref,created_at',
      ['id','actor_id,command,resource_key,idempotency_key'], ['actor_id:users:id'], `
      id ${uuid} PRIMARY KEY, actor_id ${uuid} NOT NULL, command VARCHAR(64) NOT NULL,
      resource_key VARCHAR(160) NOT NULL, idempotency_key VARBINARY(128) NOT NULL,
      payload_hash BINARY(32) NOT NULL, response_ref ${uuid} NOT NULL, created_at DATETIME(3) NOT NULL,
      CHECK (LENGTH(idempotency_key) > 0),
      UNIQUE (actor_id,command,resource_key,idempotency_key), FOREIGN KEY (actor_id) REFERENCES users(id)
    `);
    for (const [code, name] of permissions) {
      await runner.query('INSERT INTO permissions (id,code,name) VALUES (UUID(),?,?) ON DUPLICATE KEY UPDATE id = id', [code, name]);
      await runner.query(`INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p
        WHERE r.code = 'admin' AND p.code = ? ON DUPLICATE KEY UPDATE role_id = role_id`, [code]);
    }
  }

  async down(runner: QueryRunner) {
    for (const table of ['async_jobs', 'learning_instances', 'idempotency_records']) {
      const [entry] = await runner.query(`SELECT id FROM ${table} LIMIT 1`);
      if (entry) throw new Error('发布作业或学习记录已有业务数据，需保留数据后再回退');
    }
    for (const table of ['idempotency_records', 'job_items', 'async_jobs', 'learning_tasks', 'learning_instances']) {
      await runner.query(`DROP TABLE ${table}`);
    }
    for (const [code] of permissions) {
      await runner.query('DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = ?', [code]);
      await runner.query('DELETE FROM permissions WHERE code = ?', [code]);
    }
  }
}
