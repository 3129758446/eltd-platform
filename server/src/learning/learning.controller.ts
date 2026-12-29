// 提供员工学习、实践提交、导师审核、待办和培训关闭接口。资源归属、数据范围和业务截止由 Service 校验。
import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res, UsePipes } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Response } from 'express';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import { LearningPlanListDto, PracticeReviewDto, PracticeSubmissionDto, ReviewListDto, ReviewPlanOptionsDto, TaskRevisionDto,
  WorkbenchFiltersDto, WorkbenchPageDto } from './learning.dto';
import { LearningService } from './learning.service';

@Controller('api/v1')
@UsePipes(eltdValidation)
export class LearningController {
  constructor(private readonly work: OrganizationTransactions, private readonly learning: LearningService) {}

  // GET /api/v1/me/training-plans。读取员工本人的培训列表及下一项建议任务。
  @Get('me/training-plans')
  async list(@Headers('authorization') auth: string | undefined, @Query() query: LearningPlanListDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.list(access, query)));
  }

  // GET /api/v1/me/training-plans/:id。读取本人培训计划的阶段、任务和完成进度。
  @Get('me/training-plans/:id')
  async plan(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.learning.plan(access, id)));
  }

  // GET /api/v1/me/learning-tasks/:id。读取本人单项学习任务的内容和可用操作。
  @Get('me/learning-tasks/:id')
  async task(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.learning.task(access, id)));
  }

  // GET /api/v1/me/learning-tasks/:id/submissions。分页读取本人的实践提交历史。
  @Get('me/learning-tasks/:id/submissions')
  async history(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.history(access, id, query)));
  }

  // POST /api/v1/me/learning-tasks/:id/start。使用任务修订号开始学习任务。
  @Post('me/learning-tasks/:id/start')
  @HttpCode(200)
  async start(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TaskRevisionDto) {
    const trace = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.learning.start(access, id, dto, trace)), trace);
  }

  // POST /api/v1/me/learning-tasks/:id/complete。确认阅读完成，允许客户端用幂等键核对此次操作。
  @Post('me/learning-tasks/:id/complete')
  @HttpCode(200)
  async complete(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string | undefined, @Body() dto: TaskRevisionDto) {
    const trace = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.learning.complete(access, id, dto, key, trace)), trace);
  }

  // POST /api/v1/me/learning-tasks/:id/submissions。上传附件后提交实践正文及附件 ID，支持用幂等键核对。
  @Post('me/learning-tasks/:id/submissions')
  async submit(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string | undefined, @Body() dto: PracticeSubmissionDto, @Res() response: Response) {
    const trace = randomUUID();
    const result = await this.work.run(auth, true, (access) => this.learning.submit(access, id, dto, key, trace));
    response.status(result.replay ? 200 : 201).json(success(result.data, trace));
  }

  // GET /api/v1/reviews。查询导师按状态与数据范围可见的审核记录。
  @Get('reviews')
  async reviews(@Headers('authorization') auth: string | undefined, @Query() query: ReviewListDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.reviews(access, query)));
  }

  // GET /api/v1/reviews/plan-options。查询导师审核筛选可用的培训计划。
  @Get('reviews/plan-options')
  async reviewPlanOptions(@Headers('authorization') auth: string | undefined, @Query() query: ReviewPlanOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.reviewPlanOptions(access, query)));
  }

  // GET /api/v1/workbench/todos。按计划和部门范围聚合审批、实践审核和关闭待办。
  @Get('workbench/todos')
  async workbench(@Headers('authorization') auth: string | undefined, @Query() query: WorkbenchFiltersDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.workbench(access, query)));
  }

  // GET /api/v1/workbench/closures。分页返回有权处理的待关闭计划。
  @Get('workbench/closures')
  async workbenchClosures(@Headers('authorization') auth: string | undefined, @Query() query: WorkbenchPageDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.workbenchClosures(access, query)));
  }

  // GET /api/v1/workbench/expired-reviews。分页返回已到期的实践审核，并附带详情访问标记。
  @Get('workbench/expired-reviews')
  async workbenchExpiredReviews(@Headers('authorization') auth: string | undefined, @Query() query: WorkbenchPageDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.workbenchExpiredReviews(access, query)));
  }

  // GET /api/v1/submissions/:id。读取指定实践提交的证据及当前审核权限。
  @Get('submissions/:id')
  async submission(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.learning.submission(access, id)));
  }

  // POST /api/v1/submissions/:id/review。提交通过或退回决定，Service 校验最新提交和审核窗口。
  @Post('submissions/:id/review')
  @HttpCode(200)
  async review(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PracticeReviewDto) {
    const trace = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.learning.review(access, id, dto, trace)), trace);
  }

  // POST /api/v1/training-plans/:id/close。关闭符合条件的培训并归档成员结果。
  @Post('training-plans/:id/close')
  @HttpCode(200)
  async close(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TaskRevisionDto) {
    const trace = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.learning.close(access, id, dto.revision, trace)), trace);
  }
}
