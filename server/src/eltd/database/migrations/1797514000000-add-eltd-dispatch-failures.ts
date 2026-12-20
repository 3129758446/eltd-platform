import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEltdDispatchFailures1797514000000 implements MigrationInterface {
  async up(runner: QueryRunner) {
    if (!await runner.hasColumn('async_jobs', 'dispatch_failures')) {
      await runner.query('ALTER TABLE async_jobs ADD COLUMN dispatch_failures TINYINT UNSIGNED NOT NULL DEFAULT 0');
    }
  }

  async down(runner: QueryRunner) {
    if (await runner.hasColumn('async_jobs', 'dispatch_failures')) {
      await runner.query('ALTER TABLE async_jobs DROP COLUMN dispatch_failures');
    }
  }
}
