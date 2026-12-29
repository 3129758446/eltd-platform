// 读取数据库环境和端口，创建 ELTD 专用 TypeORM DataSource。数据库结构由显式迁移维护。
import { config } from 'dotenv';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';

export const ELTD_MIGRATIONS_TABLE = 'eltd_migrations';

// 加载本地 ELTD 配置文件，优先沿用已有进程环境变量。
export function loadEltdEnv() {
  config({ path: resolve(process.cwd(), '.env.eltd'), quiet: true });
}

function required(env: NodeJS.ProcessEnv, key: string) {
  const value = env[key]?.trim();
  if (!value) throw new Error(`缺少 ELTD 配置 ${key}`);
  return value;
}

// 校验端口参数的十进制格式和范围。
export function readPort(value: string, key: string) {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`${key} 必须在 1 到 65535 之间`);
  }
  return port;
}

// 限制可连接的 ELTD 数据库命名，并装配连接池和迁移配置。
export function createEltdDataSource(env: NodeJS.ProcessEnv = process.env) {
  const database = required(env, 'ELTD_MYSQL_DATABASE');
  if (!/^eltd_platform_db(?:_[a-z0-9_]+)?$/.test(database) || database.length > 64) {
    throw new Error('ELTD_MYSQL_DATABASE 必须使用 eltd_platform_db 或带环境后缀的独立库名');
  }

  return new DataSource({
    type: 'mysql',
    host: required(env, 'ELTD_MYSQL_HOST'),
    port: readPort(env.ELTD_MYSQL_PORT ?? '3306', 'ELTD_MYSQL_PORT'),
    username: required(env, 'ELTD_MYSQL_USER'),
    password: env.ELTD_MYSQL_PASSWORD ?? '',
    database,
    charset: 'utf8mb4',
    timezone: 'Z',
    connectTimeout: 2_000,
    entities: [resolve(__dirname, 'entities/*.{js,ts}')],
    migrations: [resolve(__dirname, 'migrations/*.{js,ts}')],
    migrationsTableName: ELTD_MIGRATIONS_TABLE,
    synchronize: false,
    migrationsRun: false,
  });
}
