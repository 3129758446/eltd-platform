// 根据数据库与业务用途定位文件目录，隔离不同环境和作业文件。
import { resolve } from 'node:path';
import { EltdDatabaseService } from '../database/eltd-database.service';

// 读取当前数据库环境并构建用于文件存放的目录。
export async function eltdFileDirectory(database: EltdDatabaseService, subdirectory?: 'result-exports' | 'employee-import') {
  const { options } = await database.initialize();
  if (options.type !== 'mysql' || !options.database) throw new Error('附件存储需要 ELTD MySQL 数据库');
  const base = resolve(process.env.ELTD_FILE_DIR ?? '.eltd-files', options.database);
  return subdirectory ? resolve(base, subdirectory) : base;
}
