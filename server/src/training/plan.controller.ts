// 提供培训计划、名册冻结、审批流转、导师替换及下发作业接口。HTTP 层传递修订、幂等键和审计标识，Service 在事务内决策。
import { Body, Controller, Get, Headers, HttpCode, HttpException, Param, Post, Put, Query, Res, UsePipes } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Response } from 'express';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions, validate } from '../organization/organization-access';
import { BatchRetryPublishDto, PlanApprovalListDto, PlanAssigneeOptionsDto, PlanCreateDto, PlanDraftDto, PlanEmployeeOptionsDto,
  MentorAssignmentListDto, PlanListDto, PlanMembersDto, PlanReasonDto, PlanRevisionDto, PlanRosterOptionsDto, PlanSubmitDto, PublishJobItemsDto,
  PublishJobsDto, ReassignMentorDto, RetryPublishDto, SelectionPreviewDto, TransferPlanOwnerDto } from './plan.dto';
import { PlanService } from './plan.service';

@Controller('api/v1')
@UsePipes(eltdValidation)
export class PlanController {
  constructor(private readonly work: OrganizationTransactions, private readonly plans: PlanService) {}

  // GET /api/v1/training-plans。列出当前账号可管理的培训计划。
  @Get('training-plans')
  async list(@Headers('authorization') auth: string | undefined, @Query() query: PlanListDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.list(access, query)));
  }

  // POST /api/v1/training-plans。使用名称和模式初始化计划草稿。
  @Post('training-plans')
  async create(@Headers('authorization') auth: string | undefined, @Body() dto: PlanCreateDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.create(access, dto)));
  }

  // GET /api/v1/training-plans/employee-options。分页查询当前可选员工，支持部门及岗位过滤。
  @Get('training-plans/employee-options')
  async employees(@Headers('authorization') auth: string | undefined, @Query() query: PlanRosterOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.employees(access, query)));
  }

  // GET /api/v1/training-plans/employee-filters。提供选人所需的部门树和岗位选项。
  @Get('training-plans/employee-filters')
  async employeeFilters(@Headers('authorization') auth: string | undefined) {
    return success(await this.work.run(auth, false, (access) => this.plans.employeeFilters(access)));
  }

  // GET /api/v1/training-plans/quick-course-options。查询快速培训可引用的发布课程版本。
  @Get('training-plans/quick-course-options')
  async quickCourseOptions(@Headers('authorization') auth: string | undefined, @Query() query: PlanEmployeeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.quickCourseOptions(access, query)));
  }

  // GET /api/v1/training-plans/transfer-candidates。列出当前用户可接管的计划。
  @Get('training-plans/transfer-candidates')
  async transferCandidates(@Headers('authorization') auth: string | undefined, @Query() query: PlanEmployeeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.transferCandidates(access, query)));
  }

  // GET /api/v1/training-plans/:id/owner-options。为指定计划查询符合接管条件的账号。
  @Get('training-plans/:id/owner-options')
  async ownerOptions(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PlanEmployeeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.ownerOptions(access, id, query)));
  }

  // GET /api/v1/training-plans/:id/definition-options。按计划模式查询可引用的模板或课程版本。
  @Get('training-plans/:id/definition-options')
  async definitions(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PlanEmployeeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.definitions(access, id, query)));
  }

  // GET /api/v1/training-plans/:id/assignee-options。查找计划的审批人或导师候选。
  @Get('training-plans/:id/assignee-options')
  async assignees(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PlanAssigneeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.assignees(access, id, query)));
  }

  // GET /api/v1/training-plans/mentor-assignments。查询有权调整导师的成员及其当前导师。
  @Get('training-plans/mentor-assignments')
  async mentorAssignments(@Headers('authorization') auth: string | undefined, @Query() query: MentorAssignmentListDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.mentorAssignments(access, query)));
  }

  // GET /api/v1/training-plans/:id/members/:memberId/mentor-options。查询指定计划成员可用的替换导师。
  @Get('training-plans/:id/members/:memberId/mentor-options')
  async replacementMentors(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Param('memberId', canonicalId) memberId: string, @Query() query: PlanEmployeeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.replacementMentors(access, id, memberId, query)));
  }

  // GET /api/v1/training-plans/:id。读取计划详情与当前允许执行的命令。
  @Get('training-plans/:id')
  async get(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.plans.get(access, id)));
  }

  // GET /api/v1/training-plans/:id/members。查询冻结成员和学习结果。
  @Get('training-plans/:id/members')
  async members(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PlanMembersDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.members(access, id, query)));
  }

  // PUT /api/v1/training-plans/:id/draft。按修订号保存计划时间、培训内容及选人配置。
  @Put('training-plans/:id/draft')
  async save(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanDraftDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.save(access, id, dto)));
  }

  // POST /api/v1/employees/selection-preview。计算选人结果并返回绑定本次修订的预览。
  @Post('employees/selection-preview')
  @HttpCode(200)
  async preview(@Headers('authorization') auth: string | undefined, @Body() dto: SelectionPreviewDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.preview(access, dto)));
  }

  // POST /api/v1/training-plans/:id/submit。按有效预览冻结成员并提交阶段培养审批。
  @Post('training-plans/:id/submit')
  @HttpCode(200)
  async submit(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanSubmitDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.submit(access, id, dto)));
  }

  // GET /api/v1/plan-approvals。查询授权范围内的待审批或历史审批计划。
  @Get('plan-approvals')
  async approvals(@Headers('authorization') auth: string | undefined, @Query() query: PlanApprovalListDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.approvals(access, query)));
  }

  // POST /api/v1/training-plans/:id/approve。通过当前修订的计划审批。
  @Post('training-plans/:id/approve')
  @HttpCode(200)
  async approve(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanRevisionDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.plans.decide(access, id, dto.revision, 'APPROVE', null, requestId)), requestId);
  }

  // POST /api/v1/training-plans/:id/reject。填写理由驳回待审批计划。
  @Post('training-plans/:id/reject')
  @HttpCode(200)
  async reject(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanReasonDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.plans.decide(access, id, dto.revision, 'REJECT', dto.reason, requestId)), requestId);
  }

  // POST /api/v1/training-plans/:id/withdraw。由符合条件的负责人撤回计划审批。
  @Post('training-plans/:id/withdraw')
  @HttpCode(200)
  async withdraw(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanReasonDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.decide(access, id, dto.revision, 'WITHDRAW', dto.reason)));
  }

  // POST /api/v1/training-plans/:id/cancel。填写原因取消符合状态条件的计划。
  @Post('training-plans/:id/cancel')
  @HttpCode(200)
  async cancel(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanReasonDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.plans.cancel(access, id, dto, requestId)), requestId);
  }

  // POST /api/v1/training-plans/:id/members/:memberId/reassign-mentor。按成员、修订和原因调整实践导师。
  @Post('training-plans/:id/members/:memberId/reassign-mentor')
  @HttpCode(200)
  async reassignMentor(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Param('memberId', canonicalId) memberId: string, @Body() dto: ReassignMentorDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.plans.reassignMentor(access, id, memberId, dto, requestId)), requestId);
  }

  // POST /api/v1/training-plans/:id/transfer-owner。按当前修订转移计划负责人。
  @Post('training-plans/:id/transfer-owner')
  @HttpCode(200)
  async transferOwner(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TransferPlanOwnerDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.plans.transferOwner(access, id, dto, requestId)), requestId);
  }

  // POST /api/v1/training-plans/:id/publish。受理已批准的阶段培养下发，返回异步作业回执。
  @Post('training-plans/:id/publish')
  async publish(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string, @Body() dto: PlanRevisionDto, @Res() response: Response) {
    const requestId = randomUUID();
    const command = await this.work.run(auth, true, (access) => this.plans.publish(access, id, dto.revision, key, requestId));
    response.status(command.replay ? 200 : 202).json(success(command.result, requestId));
  }

  // POST /api/v1/training-plans/:id/direct-publish。基于名单预览受理快速培训直接下发。
  @Post('training-plans/:id/direct-publish')
  async directPublish(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string, @Body() dto: PlanSubmitDto, @Res() response: Response) {
    const requestId = randomUUID();
    const command = await this.work.run(auth, true, (access) => this.plans.publish(access, id, dto.revision, key, requestId, dto.previewId));
    response.status(command.replay ? 200 : 202).json(success(command.result, requestId));
  }

  // GET /api/v1/jobs。按状态、计划条件查询有权读取的下发作业。
  @Get('jobs')
  async jobs(@Headers('authorization') auth: string | undefined, @Query() query: PublishJobsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.jobs(access, query)));
  }

  // GET /api/v1/jobs/:id/items。查询下发作业的成员级检查点。
  @Get('jobs/:id/items')
  async jobItems(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PublishJobItemsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.jobItems(access, id, query)));
  }

  // POST /api/v1/jobs/batch-retry。逐项核对预期轮次并申请重试，返回每项的处理结论。
  @Post('jobs/batch-retry')
  @HttpCode(200)
  async batchRetry(@Headers('authorization') auth: string | undefined, @Headers('idempotency-key') key: string,
    @Body() dto: BatchRetryPublishDto) {
    await this.work.run(auth, false, (access) => access.requirePermission('training:plan:create'));
    validate(typeof key === 'string' && /^[!-~]{1,128}$/.test(key), '请提供有效的 Idempotency-Key');
    const items: ({ jobId: string; outcome: 'ACCEPTED' | 'REPLAYED'; attempt: number; status: string } |
      { jobId: string; outcome: 'REJECTED'; reason: string; message: string })[] = [];
    // 逐条独立提交，某个作业的权限或状态变化不会回滚其余已受理的作业。
    for (const { jobId, expectedAttempt } of dto.items) {
      try {
        const { replay, result } = await this.work.run(auth, true,
          (access) => this.plans.retry(access, jobId, expectedAttempt, key, randomUUID()));
        items.push({ jobId, outcome: replay ? 'REPLAYED' : 'ACCEPTED', attempt: result.attempt, status: result.status });
      } catch (error) {
        if (!(error instanceof HttpException) || ![401, 403, 404, 409, 422, 503].includes(error.getStatus())) throw error;
        const failure = error.getResponse() as { msg: string; data: { reason: string } };
        items.push({ jobId, outcome: 'REJECTED', reason: failure.data.reason, message: failure.msg });
      }
    }
    return success({ items });
  }

  // GET /api/v1/jobs/:id。读取下发作业进度和当前可用命令。
  @Get('jobs/:id')
  async job(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.plans.job(access, id)));
  }

  // POST /api/v1/jobs/:id/retry。基于原作业、预期轮次及幂等键申请再次执行。
  @Post('jobs/:id/retry')
  async retry(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string, @Body() dto: RetryPublishDto, @Res() response: Response) {
    const requestId = randomUUID();
    const command = await this.work.run(auth, true, (access) => this.plans.retry(access, id, dto.expectedAttempt, key, requestId));
    response.status(command.replay ? 200 : 202).json(success(command.result, requestId));
  }
}
