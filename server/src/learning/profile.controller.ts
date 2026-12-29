// 按本人或组织授权路径提供学习档案。列表、任务和实践证据是逐层深入的只读接口。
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

  // GET /api/v1/me/training-profile。读取登录员工本人的培训档案。
  @Get('me/training-profile')
  async mine(@Headers('authorization') auth: string | undefined, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.profile(access, undefined, page)));
  }

  // GET /api/v1/employees/:id/training-profile。按当前管理范围读取指定员工档案。
  @Get('employees/:id/training-profile')
  async employee(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.profile(access, id, page)));
  }

  // GET /api/v1/me/training-profile/plans/:planId/tasks。读取本人指定计划的任务证据。
  @Get('me/training-profile/plans/:planId/tasks')
  async myTasks(@Headers('authorization') auth: string | undefined, @Param('planId', canonicalId) planId: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.tasks(access, undefined, planId, page)));
  }

  // GET /api/v1/employees/:id/training-profile/plans/:planId/tasks。查询授权员工指定计划的任务证据。
  @Get('employees/:id/training-profile/plans/:planId/tasks')
  async employeeTasks(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Param('planId', canonicalId) planId: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.tasks(access, id, planId, page)));
  }

  // GET /api/v1/me/training-profile/plans/:planId/tasks/:taskId/submissions。读取本人任务对应的历史实践和导师审核。
  @Get('me/training-profile/plans/:planId/tasks/:taskId/submissions')
  async mySubmissions(@Headers('authorization') auth: string | undefined, @Param('planId', canonicalId) planId: string,
    @Param('taskId', canonicalId) taskId: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.submissions(access, undefined, planId, taskId, page)));
  }

  // GET /api/v1/employees/:id/training-profile/plans/:planId/tasks/:taskId/submissions。读取授权员工指定任务的实践证据。
  @Get('employees/:id/training-profile/plans/:planId/tasks/:taskId/submissions')
  async employeeSubmissions(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Param('planId', canonicalId) planId: string, @Param('taskId', canonicalId) taskId: string, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.profiles.submissions(access, id, planId, taskId, page)));
  }
}
