import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res, UsePipes } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Response } from 'express';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import { ResultExportDto, RetryResultExportDto } from './analytics.dto';
import { ResultExportService } from './result-export.service';

@Controller('api/v1/jobs/result-export')
@UsePipes(eltdValidation)
export class ResultExportController {
  constructor(private readonly work: OrganizationTransactions, private readonly exports: ResultExportService) {}

  @Post()
  async submit(@Headers('authorization') auth: string | undefined, @Headers('idempotency-key') key: string | undefined,
    @Body() dto: ResultExportDto, @Res() response: Response) {
    const requestId = randomUUID();
    const result = await this.work.run(auth, true, (access) => this.exports.submit(access, dto.filter, key, requestId));
    response.status(result.replay ? 200 : 202).json(success(result.receipt, requestId));
  }

  @Get()
  async list(@Headers('authorization') auth: string | undefined, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.exports.list(access, query)));
  }

  @Get(':id')
  async detail(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.exports.detail(access, id)));
  }

  @Post(':id/retry')
  @HttpCode(202)
  async retry(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: RetryResultExportDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.exports.retry(access, id, dto.expectedAttempt, requestId)), requestId);
  }
}
