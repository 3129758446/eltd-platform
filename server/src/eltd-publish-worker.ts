// 独立后台进程入口。加载与 HTTP 服务相同的业务模块，通过应用上下文运行作业 Worker。
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { loadEltdEnv } from './database/config';
import { EltdModule } from './eltd.module';

// 检查 Redis 配置，启用 Worker 并注册优雅关闭钩子，不启动 HTTP 监听。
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
