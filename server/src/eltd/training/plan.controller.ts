import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res, UsePipes } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Response } from 'express';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { PlanApprovalListDto, PlanAssigneeOptionsDto, PlanCreateDto, PlanDraftDto, PlanEmployeeOptionsDto, PlanListDto, PlanMembersDto,
  PlanReasonDto, PlanRevisionDto, PlanRosterOptionsDto, PlanSubmitDto, RetryPublishDto, SelectionPreviewDto, TransferPlanOwnerDto } from './plan.dto';
import { PlanService } from './plan.service';

@Controller('api/v1')
@UsePipes(eltdValidation)
export class PlanController {
  constructor(private readonly work: OrganizationTransactions, private readonly plans: PlanService) {}

  @Get('training-plans')
  async list(@Headers('authorization') auth: string | undefined, @Query() query: PlanListDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.list(access, query)));
  }

  @Post('training-plans')
  async create(@Headers('authorization') auth: string | undefined, @Body() dto: PlanCreateDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.create(access, dto)));
  }

  @Get('training-plans/employee-options')
  async employees(@Headers('authorization') auth: string | undefined, @Query() query: PlanRosterOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.employees(access, query)));
  }

  @Get('training-plans/employee-filters')
  async employeeFilters(@Headers('authorization') auth: string | undefined) {
    return success(await this.work.run(auth, false, (access) => this.plans.employeeFilters(access)));
  }

  @Get('training-plans/transfer-candidates')
  async transferCandidates(@Headers('authorization') auth: string | undefined, @Query() query: PlanEmployeeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.transferCandidates(access, query)));
  }

  @Get('training-plans/:id/owner-options')
  async ownerOptions(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PlanEmployeeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.ownerOptions(access, id, query)));
  }

  @Get('training-plans/:id/definition-options')
  async definitions(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PlanEmployeeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.definitions(access, id, query)));
  }

  @Get('training-plans/:id/assignee-options')
  async assignees(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PlanAssigneeOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.assignees(access, id, query)));
  }

  @Get('training-plans/:id')
  async get(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.plans.get(access, id)));
  }

  @Get('training-plans/:id/members')
  async members(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PlanMembersDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.members(access, id, query)));
  }

  @Put('training-plans/:id/draft')
  async save(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanDraftDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.save(access, id, dto)));
  }

  @Post('employees/selection-preview')
  @HttpCode(200)
  async preview(@Headers('authorization') auth: string | undefined, @Body() dto: SelectionPreviewDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.preview(access, dto)));
  }

  @Post('training-plans/:id/submit')
  @HttpCode(200)
  async submit(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanSubmitDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.submit(access, id, dto)));
  }

  @Get('plan-approvals')
  async approvals(@Headers('authorization') auth: string | undefined, @Query() query: PlanApprovalListDto) {
    return success(await this.work.run(auth, false, (access) => this.plans.approvals(access, query)));
  }

  @Post('training-plans/:id/approve')
  @HttpCode(200)
  async approve(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanRevisionDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.plans.decide(access, id, dto.revision, 'APPROVE', null, requestId)), requestId);
  }

  @Post('training-plans/:id/reject')
  @HttpCode(200)
  async reject(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanReasonDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.plans.decide(access, id, dto.revision, 'REJECT', dto.reason, requestId)), requestId);
  }

  @Post('training-plans/:id/withdraw')
  @HttpCode(200)
  async withdraw(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: PlanReasonDto) {
    return success(await this.work.run(auth, true, (access) => this.plans.decide(access, id, dto.revision, 'WITHDRAW', dto.reason)));
  }

  @Post('training-plans/:id/transfer-owner')
  @HttpCode(200)
  async transferOwner(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TransferPlanOwnerDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.plans.transferOwner(access, id, dto, requestId)), requestId);
  }

  @Post('training-plans/:id/publish')
  async publish(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string, @Body() dto: PlanRevisionDto, @Res() response: Response) {
    const requestId = randomUUID();
    const command = await this.work.run(auth, true, (access) => this.plans.publish(access, id, dto.revision, key, requestId));
    response.status(command.replay ? 200 : 202).json(success(command.result, requestId));
  }

  @Post('training-plans/:id/direct-publish')
  async directPublish(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string, @Body() dto: PlanSubmitDto, @Res() response: Response) {
    const requestId = randomUUID();
    const command = await this.work.run(auth, true, (access) => this.plans.publish(access, id, dto.revision, key, requestId, dto.previewId));
    response.status(command.replay ? 200 : 202).json(success(command.result, requestId));
  }

  @Get('jobs/:id')
  async job(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.plans.job(access, id)));
  }

  @Post('jobs/:id/retry')
  async retry(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string,
    @Headers('idempotency-key') key: string, @Body() dto: RetryPublishDto, @Res() response: Response) {
    const requestId = randomUUID();
    const command = await this.work.run(auth, true, (access) => this.plans.retry(access, id, dto.expectedAttempt, key, requestId));
    response.status(command.replay ? 200 : 202).json(success(command.result, requestId));
  }
}
