import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { loadEltdEnv, readPort } from './database/config';
import { EltdModule } from './eltd.module';

async function bootstrap() {
  loadEltdEnv();
  const app = await NestFactory.create(EltdModule);
  app.enableShutdownHooks();
  const port = readPort(process.env.ELTD_PORT ?? '3001', 'ELTD_PORT');
  await app.listen(port, process.env.ELTD_ADDRESS ?? '127.0.0.1');
}

void bootstrap();
