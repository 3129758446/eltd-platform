import { Controller, Get, Headers, Param, Query, UsePipes } from '@nestjs/common';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import { TrainingProfileService } from './profile.service';

@Controller('api/v1')
@UsePipes(eltdValidation)
export class TrainingProfileController {
  constructor(private readonly work: OrganizationTransactions, private readonly profiles: TrainingProfileService) {}

  @Get('me/training-profile')
  async mine(@Headers('authorization') auth: string | undefined, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.profile(access, undefined, page)));
  }

  @Get('employees/:id/training-profile')
  async employee(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.profile(access, id, page)));
  }

  @Get('me/training-profile/plans/:planId/tasks')
  async myTasks(@Headers('authorization') auth: string | undefined, @Param('planId', canonicalId) planId: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.tasks(access, undefined, planId, page)));
  }

  @Get('employees/:id/training-profile/plans/:planId/tasks')
  async employeeTasks(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Param('planId', canonicalId) planId: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.tasks(access, id, planId, page)));
  }

  @Get('me/training-profile/plans/:planId/tasks/:taskId/submissions')
  async mySubmissions(@Headers('authorization') auth: string | undefined, @Param('planId', canonicalId) planId: string,
    @Param('taskId', canonicalId) taskId: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.submissions(access, undefined, planId, taskId, page)));
  }

  @Get('employees/:id/training-profile/plans/:planId/tasks/:taskId/submissions')
  async employeeSubmissions(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Param('planId', canonicalId) planId: string, @Param('taskId', canonicalId) taskId: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.submissions(access, id, planId, taskId, page)));
  }
}
