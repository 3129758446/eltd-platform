import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { loadEltdEnv } from './eltd/database/config';
import { EltdModule } from './eltd/eltd.module';

async function startWorker() {
  loadEltdEnv();
  if (!process.env.ELTD_REDIS_URL?.trim()) throw new Error('缺少 ELTD_REDIS_URL');
  process.env.ELTD_PUBLISH_WORKER_ENABLED = 'true';
  const worker = await NestFactory.createApplicationContext(EltdModule, { abortOnError: false });
  worker.enableShutdownHooks();
}

void startWorker().catch(() => {
  console.error('ELTD 下发 Worker 启动失败，请检查数据库、Redis 和环境配置');
  process.exitCode = 1;
});
