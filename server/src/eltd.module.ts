// 装配 ELTD 后端各业务的 Controller、Service、数据库、后台 Worker 和统一异常过滤器。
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
import { EmployeeImportController } from './organization/employee-import.controller';
import { EmployeeImportService } from './organization/employee-import.service';
import { EmployeeImportWorker } from './organization/employee-import.worker';
import { EltdCourseCategoryController } from './resources/course-category.controller';
import { EltdCourseCategoryService } from './resources/course-category.service';
import { EltdCourseController } from './resources/course.controller';
import { EltdCourseService } from './resources/course.service';
import { CourseFileUploadGuard, EltdFileController } from './resources/file.controller';
import { EltdFileService } from './resources/file.service';
import { TemplateController } from './training/template.controller';
import { TemplateService } from './training/template.service';
import { PlanController } from './training/plan.controller';
import { PlanService } from './training/plan.service';
import { PublishQueue } from './training/publish-queue';
import { LearningController } from './learning/learning.controller';
import { LearningService } from './learning/learning.service';
import { TrainingProfileController } from './learning/profile.controller';
import { TrainingProfileService } from './learning/profile.service';
import { AnalyticsController } from './analytics/analytics.controller';
import { AnalyticsService } from './analytics/analytics.service';
import { ResultExportController } from './analytics/result-export.controller';
import { ResultExportService } from './analytics/result-export.service';
import { ResultExportWorker } from './analytics/result-export.worker';

@Module({
  controllers: [EltdHealthController, EltdAuthController, OrganizationController, EltdCourseCategoryController, EltdCourseController, EltdFileController,
    TemplateController, ResultExportController, EmployeeImportController, PlanController, LearningController, TrainingProfileController, AnalyticsController],
  providers: [
    { provide: DataSource, useFactory: () => createEltdDataSource() },
    EltdDatabaseService,
    { provide: ELTD_AUTH_CONFIG, useFactory: () => readEltdAuthConfig() },
    EltdAuthService,
    OrganizationTransactions,
    OrganizationService,
    OrganizationSystemService,
    EmployeeImportService,
    EmployeeImportWorker,
    EltdCourseCategoryService,
    EltdCourseService,
    CourseFileUploadGuard,
    EltdFileService,
    TemplateService,
    PlanService,
    PublishQueue,
    LearningService,
    TrainingProfileService,
    AnalyticsService,
    ResultExportService,
    ResultExportWorker,
    { provide: APP_FILTER, useClass: EltdExceptionFilter },
  ],
})
export class EltdModule {}
