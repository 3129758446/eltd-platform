import { resolve } from 'node:path';
import { EltdDatabaseService } from '../database/eltd-database.service';

export async function eltdFileDirectory(database: EltdDatabaseService, subdirectory?: 'result-exports' | 'employee-import') {
  const { options } = await database.initialize();
  if (options.type !== 'mysql' || !options.database) throw new Error('附件存储需要 ELTD MySQL 数据库');
  const base = resolve(process.env.ELTD_FILE_DIR ?? '.eltd-files', options.database);
  return subdirectory ? resolve(base, subdirectory) : base;
}
