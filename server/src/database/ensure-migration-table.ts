// 辅助 MySQL 建表迁移断点续跑，为已存在的表核对关键结构。
import { QueryRunner } from 'typeorm';

const options = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci';

// 表不存在时执行建表定义，已有表则检查列、约束和索引等兼容条件。
export async function ensureMigrationTable(
  runner: QueryRunner, name: string, columnNames: string, uniqueKeys: string[], foreignKeys: string[], definition: string,
  expectedChecks = 1,
) {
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
    || Number(check.total) !== expectedChecks
    || (name === 'role_scopes' && columns.find(({ name }) => name === 'scope_key')?.extra !== 'STORED GENERATED')) {
    throw new Error(`ELTD 迁移发现既有表 ${name} 与本阶段契约不一致，需要先核对表结构`);
  }
}
