import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, UsePipes } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import { TemplateContentDto, TemplateCopyDto, TemplateCourseOptionsDto, TemplateCreateDto, TemplateDraftDto, TemplateListDto, TemplateRevisionDto } from './template.dto';
import { TemplateService } from './template.service';

@Controller('api/v1')
@UsePipes(eltdValidation)
export class TemplateController {
  constructor(private readonly work: OrganizationTransactions, private readonly templates: TemplateService) {}

  @Get('templates')
  async list(@Headers('authorization') auth: string | undefined, @Query() query: TemplateListDto) {
    return success(await this.work.run(auth, false, (access) => this.templates.list(access, query)));
  }

  @Get('templates/course-options')
  async courseOptions(@Headers('authorization') auth: string | undefined, @Query() query: TemplateCourseOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.templates.choices(access, query)));
  }

  @Get('templates/position-options')
  async positionOptions(@Headers('authorization') auth: string | undefined, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.templates.positions(access, query)));
  }

  @Post('templates')
  async create(@Headers('authorization') auth: string | undefined, @Body() dto: TemplateCreateDto) {
    return success(await this.work.run(auth, true, (access) => this.templates.create(access, dto)));
  }

  @Post('templates/draft-import')
  async importDraft(@Headers('authorization') auth: string | undefined, @Body() dto: TemplateContentDto) {
    return success(await this.work.run(auth, true, (access) => this.templates.importDraft(access, dto)));
  }

  @Get('templates/:id/versions')
  async history(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.templates.history(access, id, query)));
  }

  @Post('templates/:id/versions')
  async copy(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TemplateCopyDto) {
    return success(await this.work.run(auth, true, (access) => this.templates.copy(access, id, dto.sourceVersionId)));
  }

  @Get('template-versions/:id')
  async version(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.templates.version(access, id)));
  }

  @Put('template-versions/:id/draft')
  async save(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TemplateDraftDto) {
    return success(await this.work.run(auth, true, (access) => this.templates.save(access, id, dto)));
  }

  @Post('template-versions/:id/publish')
  @HttpCode(200)
  async publish(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TemplateRevisionDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.templates.publish(access, id, dto.revision, requestId)), requestId);
  }
}
