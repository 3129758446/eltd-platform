// 提供员工导入模板和异步作业接口。工作簿文件先上传，再用文件 ID 发起导入。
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

// 校验创建导入所需的已上传文件 ID。
class ImportDto { @Uuid() fileId!: string; }
// 校验请求对应的执行轮次，是否能重试由 Service 判断。
class RetryDto { @IsInt() @Min(1) @Max(4294967295) expectedAttempt!: number; }

@Controller('api/v1/jobs/employee-import')
@UsePipes(eltdValidation)
export class EmployeeImportController {
  constructor(private readonly work: OrganizationTransactions, private readonly imports: EmployeeImportService) {}

  // GET /api/v1/jobs/employee-import/template。下载授权范围内使用的员工导入模板。
  @Get('template')
  async template(@Headers('authorization') auth: string | undefined, @Res({ passthrough: true }) response: Response) {
    const bytes = await this.work.run(auth, false, (access) => this.imports.template(access));
    response.attachment('员工导入模板.xlsx').type(workbookMime).set('Cache-Control', 'private, no-store');
    return new StreamableFile(bytes);
  }

  // POST /api/v1/jobs/employee-import。使用文件 ID 和幂等键创建作业，返回异步受理回执。
  @Post()
  async submit(@Headers('authorization') auth: string | undefined, @Headers('idempotency-key') key: string | undefined,
    @Body() dto: ImportDto, @Res() response: Response) {
    const requestId = randomUUID();
    const result = await this.work.run(auth, true, (access) => this.imports.submit(access, dto.fileId, key, requestId));
    response.status(result.replay ? 200 : 202).json(success(result.receipt, requestId));
  }

  // GET /api/v1/jobs/employee-import。分页查询本账号有权访问的导入作业。
  @Get()
  async list(@Headers('authorization') auth: string | undefined, @Query() page: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.imports.list(access, page)));
  }

  // GET /api/v1/jobs/employee-import/:id。读取执行进度及失败报告引用。
  @Get(':id')
  async detail(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.imports.detail(access, id)));
  }

  // POST /api/v1/jobs/employee-import/:id/retry。基于当前执行轮次再次派发可重试的失败作业。
  @Post(':id/retry')
  @HttpCode(202)
  async retry(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: RetryDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.imports.retry(access, id, dto.expectedAttempt, requestId)), requestId);
  }
}
