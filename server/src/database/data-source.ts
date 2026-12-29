// 提供 TypeORM CLI 可直接导入的 ELTD 数据源，用于执行数据库迁移。
import { createEltdDataSource, loadEltdEnv } from './config';

loadEltdEnv();

export default createEltdDataSource();
