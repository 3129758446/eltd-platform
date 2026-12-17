import { Module } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createEltdDataSource } from './database/config';
import { EltdDatabaseService } from './database/eltd-database.service';
import { EltdHealthController } from './health.controller';

@Module({
  controllers: [EltdHealthController],
  providers: [
    { provide: DataSource, useFactory: () => createEltdDataSource() },
    EltdDatabaseService,
  ],
})
export class EltdModule {}
