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

  @Get()
  async summary(@Headers('authorization') auth: string | undefined, @Query() query: AnalyticsFilterDto) {
    return success(await this.work.run(auth, false, (access) => this.analytics.summary(access, query)));
  }

  @Get('members')
  async members(@Headers('authorization') auth: string | undefined, @Query() query: AnalyticsMembersDto) {
    return success(await this.work.run(auth, false, (access) => this.analytics.members(access, query)));
  }

  @Get('plan-options')
  async options(@Headers('authorization') auth: string | undefined, @Query() query: AnalyticsPlansDto) {
    return success(await this.work.run(auth, false, (access) => this.analytics.planOptions(access, query)));
  }
}
