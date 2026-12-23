import { config } from 'dotenv';
import { resolve } from 'node:path';

// 测试使用单独的 MYSQL_* 凭据创建随机库。CI 注入的环境变量优先于本地文件。
config({ path: resolve(process.cwd(), '.env'), quiet: true });
