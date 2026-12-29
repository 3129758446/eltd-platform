// 提供培训统计总览、成员明细及计划筛选接口，由 Service 统一统计口径。
import { Controller, Get, Headers, Query, UsePipes } from '@nestjs/common';
import { success } from '../auth/auth.errors';
import { eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { AnalyticsFilterDto, AnalyticsMembersDto, AnalyticsPlansDto } from './analytics.dto';
import { AnalyticsService } from './analytics.service';

@Controller('api/v1/analytics/training')
@UsePipes(eltdValidation)
export class AnalyticsController {
  constructor(private readonly work: OrganizationTransactions, private readonly analytics: AnalyticsService) {}

  // GET /api/v1/analytics/training。读取选定计划或部门范围内的汇总指标。
  @Get()
  async summary(@Headers('authorization') auth: string | undefined, @Query() query: AnalyticsFilterDto) {
    return success(await this.work.run(auth, false, (access) => this.analytics.summary(access, query)));
  }

  // GET /api/v1/analytics/training/members。按统计指标分页读取成员和学习进度。
  @Get('members')
  async members(@Headers('authorization') auth: string | undefined, @Query() query: AnalyticsMembersDto) {
    return success(await this.work.run(auth, false, (access) => this.analytics.members(access, query)));
  }

  // GET /api/v1/analytics/training/plan-options。搜索当前授权范围内可筛选的计划。
  @Get('plan-options')
  async options(@Headers('authorization') auth: string | undefined, @Query() query: AnalyticsPlansDto) {
    return success(await this.work.run(auth, false, (access) => this.analytics.planOptions(access, query)));
  }
}
