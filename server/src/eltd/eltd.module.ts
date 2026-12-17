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
import { OrganizationTransactions } from './organization/organization-access';
import { OrganizationController } from './organization/organization.controller';
import { OrganizationService } from './organization/organization.service';
import { OrganizationSystemService } from './organization/organization-system.service';

@Module({
  controllers: [EltdHealthController, EltdAuthController, OrganizationController],
  providers: [
    { provide: DataSource, useFactory: () => createEltdDataSource() },
    EltdDatabaseService,
    { provide: ELTD_AUTH_CONFIG, useFactory: () => readEltdAuthConfig() },
    EltdAuthService,
    OrganizationTransactions,
    OrganizationService,
    OrganizationSystemService,
    { provide: APP_FILTER, useClass: EltdExceptionFilter },
  ],
})
export class EltdModule {}
