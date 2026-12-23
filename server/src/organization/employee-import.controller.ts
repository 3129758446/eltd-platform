import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res, StreamableFile, UsePipes } from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { Response } from 'express';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { EmployeeImportService } from './employee-import.service';
import { workbookMime } from './employee-import-workbook';
import { OrganizationTransactions } from './organization-access';
import { PageDto, Uuid } from './organization.dto';

class ImportDto { @Uuid() fileId!: string; }
class RetryDto { @IsInt() @Min(1) @Max(4294967295) expectedAttempt!: number; }

@Controller('api/v1/jobs/employee-import')
@UsePipes(eltdValidation)
export class EmployeeImportController {
  constructor(private readonly work: OrganizationTransactions, private readonly imports: EmployeeImportService) {}

  @Get('template')
  async template(@Headers('authorization') auth: string | undefined, @Res({ passthrough: true }) response: Response) {
    const bytes = await this.work.run(auth, false, (access) => this.imports.template(access));
    response.attachment('员工导入模板.xlsx').type(workbookMime).set('Cache-Control', 'private, no-store');
    return new StreamableFile(bytes);
  }

  @Post()
  async submit(@Headers('authorization') auth: string | undefined, @Headers('idempotency-key') key: string | undefined,
    @Body() dto: ImportDto, @Res() response: Response) {
    const requestId = randomUUID();
    const result = await this.work.run(auth, true, (access) => this.imports.submit(access, dto.fileId, key, requestId));
    response.status(result.replay ? 200 : 202).json(success(result.receipt, requestId));
  }

  @Get()
  async list(@Headers('authorization') auth: string | undefined, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.imports.list(access, page)));
  }

  @Get(':id')
  async detail(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.imports.detail(access, id)));
  }

  @Post(':id/retry')
  @HttpCode(202)
  async retry(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: RetryDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.imports.retry(access, id, dto.expectedAttempt, requestId)), requestId);
  }
}
