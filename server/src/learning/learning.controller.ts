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

  @Get('me/training-plans')
  async list(@Headers('authorization') auth: string | undefined, @Query() query: LearningPlanListDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.list(access, query)));
  }

  @Get('me/training-plans/:id')
  async plan(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.learning.plan(access, id)));
  }

  @Get('me/learning-tasks/:id')
  async task(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.learning.task(access, id)));
  }

  @Get('me/learning-tasks/:id/submissions')
  async history(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.history(access, id, query)));
  }

  @Post('me/learning-tasks/:id/start')
  @HttpCode(200)
  async start(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TaskRevisionDto) {
    const trace = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.learning.start(access, id, dto, trace)), trace);
  }

  @Post('me/learning-tasks/:id/complete')
  @HttpCode(200)
  async complete(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string | undefined, @Body() dto: TaskRevisionDto) {
    const trace = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.learning.complete(access, id, dto, key, trace)), trace);
  }

  @Post('me/learning-tasks/:id/submissions')
  async submit(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string | undefined, @Body() dto: PracticeSubmissionDto, @Res() response: Response) {
    const trace = randomUUID();
    const result = await this.work.run(auth, true, (access) => this.learning.submit(access, id, dto, key, trace));
    response.status(result.replay ? 200 : 201).json(success(result.data, trace));
  }

  @Get('reviews')
  async reviews(@Headers('authorization') auth: string | undefined, @Query() query: ReviewListDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.reviews(access, query)));
  }

  @Get('reviews/plan-options')
  async reviewPlanOptions(@Headers('authorization') auth: string | undefined, @Query() query: ReviewPlanOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.reviewPlanOptions(access, query)));
  }

  @Get('workbench/todos')
  async workbench(@Headers('authorization') auth: string | undefined, @Query() query: WorkbenchFiltersDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.workbench(access, query)));
  }

  @Get('workbench/closures')
  async workbenchClosures(@Headers('authorization') auth: string | undefined, @Query() query: WorkbenchPageDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.workbenchClosures(access, query)));
  }

  @Get('workbench/expired-reviews')
  async workbenchExpiredReviews(@Headers('authorization') auth: string | undefined, @Query() query: WorkbenchPageDto) {
    return success(await this.work.run(auth, false, (access) => this.learning.workbenchExpiredReviews(access, query)));
  }

  @Get('submissions/:id')
  async submission(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.learning.submission(access, id)));
  }

  @Post('submissions/:id/review')
  @HttpCode(200)
  async review(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PracticeReviewDto) {
    const trace = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.learning.review(access, id, dto, trace)), trace);
  }

  @Post('training-plans/:id/close')
  @HttpCode(200)
  async close(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TaskRevisionDto) {
    const trace = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.learning.close(access, id, dto.revision, trace)), trace);
  }
}
