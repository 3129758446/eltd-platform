// 提供培养模板列表、版本编辑、资源候选及发布接口。模板正文由有序阶段和任务构成。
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

  // GET /api/v1/templates。分页查询模板及其供新计划使用的可用性。
  @Get('templates')
  async list(@Headers('authorization') auth: string | undefined, @Query() query: TemplateListDto) {
    return success(await this.work.run(auth, false, (access) => this.templates.list(access, query)));
  }

  // GET /api/v1/templates/course-options。查询模板阅读任务可引用的课程版本。
  @Get('templates/course-options')
  async courseOptions(@Headers('authorization') auth: string | undefined, @Query() query: TemplateCourseOptionsDto) {
    return success(await this.work.run(auth, false, (access) => this.templates.choices(access, query)));
  }

  // GET /api/v1/templates/position-options。返回模板表单用的最小岗位候选信息。
  @Get('templates/position-options')
  async positionOptions(@Headers('authorization') auth: string | undefined, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.templates.positions(access, query)));
  }

  // POST /api/v1/templates。创建模板及初始草稿。
  @Post('templates')
  async create(@Headers('authorization') auth: string | undefined, @Body() dto: TemplateCreateDto) {
    return success(await this.work.run(auth, true, (access) => this.templates.create(access, dto)));
  }

  // POST /api/v1/templates/draft-import。从完整的编排内容创建独立模板草稿。
  @Post('templates/draft-import')
  async importDraft(@Headers('authorization') auth: string | undefined, @Body() dto: TemplateContentDto) {
    return success(await this.work.run(auth, true, (access) => this.templates.importDraft(access, dto)));
  }

  // GET /api/v1/templates/:id/versions。分页查询模板的历史版本。
  @Get('templates/:id/versions')
  async history(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.templates.history(access, id, query)));
  }

  // POST /api/v1/templates/:id/versions。复制指定版本的编排内容生成新草稿。
  @Post('templates/:id/versions')
  async copy(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TemplateCopyDto) {
    return success(await this.work.run(auth, true, (access) => this.templates.copy(access, id, dto.sourceVersionId)));
  }

  // GET /api/v1/template-versions/:id。读取模板版本的阶段和任务结构。
  @Get('template-versions/:id')
  async version(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.templates.version(access, id)));
  }

  // PUT /api/v1/template-versions/:id/draft。按修订号保存完整草稿。
  @Put('template-versions/:id/draft')
  async save(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TemplateDraftDto) {
    return success(await this.work.run(auth, true, (access) => this.templates.save(access, id, dto)));
  }

  // POST /api/v1/template-versions/:id/publish。发布当前修订，Service 校验编排结构与课程引用。
  @Post('template-versions/:id/publish')
  @HttpCode(200)
  async publish(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: TemplateRevisionDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.templates.publish(access, id, dto.revision, requestId)), requestId);
  }
}
