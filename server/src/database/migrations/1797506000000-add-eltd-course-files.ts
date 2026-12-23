import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensureMigrationTable } from '../ensure-migration-table';

const uuid = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';

export class AddEltdCourseFiles1797506000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await ensureMigrationTable(runner, 'files', 'id,owner_id,object_key,original_name,mime,size_bytes,purpose,status,expires_at',
      ['id', 'object_key'], ['owner_id:users:id'], `
        id ${uuid} PRIMARY KEY,
        owner_id ${uuid} NOT NULL,
        object_key ${uuid} NOT NULL UNIQUE,
        original_name VARCHAR(255) NOT NULL,
        mime VARCHAR(128) NOT NULL,
        size_bytes BIGINT UNSIGNED NOT NULL,
        purpose VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        status VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        expires_at DATETIME(3) NULL,
        CHECK (size_bytes > 0 AND purpose IN ('COURSE_RESOURCE','PRACTICE_ATTACHMENT','EMPLOYEE_IMPORT','RESULT_EXPORT','ERROR_REPORT')
          AND status IN ('AVAILABLE','BLOCKED','EXPIRED')),
        FOREIGN KEY (owner_id) REFERENCES users(id)
      `);
    await ensureMigrationTable(runner, 'course_version_files', 'course_version_id,file_id', ['course_version_id,file_id'],
      ['course_version_id:course_versions:id', 'file_id:files:id'], `
        course_version_id ${uuid} NOT NULL,
        file_id ${uuid} NOT NULL,
        PRIMARY KEY (course_version_id, file_id),
        KEY ix_course_version_file_reverse (file_id, course_version_id),
        FOREIGN KEY (course_version_id) REFERENCES course_versions(id),
        FOREIGN KEY (file_id) REFERENCES files(id)
      `, 0);
  }

  async down(runner: QueryRunner) {
    if (await runner.hasTable('files')) {
      const [file] = await runner.query('SELECT id FROM files LIMIT 1');
      if (file) throw new Error('课程附件已有业务记录，需要先保留附件元数据及存储卷');
    }
    await runner.query('DROP TABLE IF EXISTS course_version_files');
    await runner.query('DROP TABLE IF EXISTS files');
  }
}
