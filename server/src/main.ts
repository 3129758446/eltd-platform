// NestJS HTTP 服务启动入口，读取运行配置并启动 API 监听。
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { loadEltdEnv, readPort } from './database/config';
import { EltdModule } from './eltd.module';

// 创建 HTTP 应用，设置请求体和关闭钩子，再按配置监听。
async function bootstrap() {
  loadEltdEnv();
  const app = await NestFactory.create<NestExpressApplication>(EltdModule);
  app.useBodyParser('json', { limit: '3mb' });
  app.enableShutdownHooks();
  const port = readPort(process.env.ELTD_PORT ?? '3001', 'ELTD_PORT');
  await app.listen(port, process.env.ELTD_ADDRESS ?? '127.0.0.1');
}

void bootstrap();
