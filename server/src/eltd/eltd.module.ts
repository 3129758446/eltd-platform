import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { createEltdDataSource } from './database/config';
import { EltdDatabaseService } from './database/eltd-database.service';
import { EltdHealthController } from './health.controller';
import { ELTD_AUTH_CONFIG, readEltdAuthConfig } from './auth/auth.config';
import { EltdAuthController } from './auth/auth.controller';
import { EltdAuthService } from './auth/auth.service';
import { EltdExceptionFilter } from './auth/exception.filter';

@Module({
  controllers: [EltdHealthController, EltdAuthController],
  providers: [
    { provide: DataSource, useFactory: () => createEltdDataSource() },
    EltdDatabaseService,
    { provide: ELTD_AUTH_CONFIG, useFactory: () => readEltdAuthConfig() },
    EltdAuthService,
    { provide: APP_FILTER, useClass: EltdExceptionFilter },
  ],
})
export class EltdModule {}
