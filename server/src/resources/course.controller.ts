// 提供课程目录和版本生命周期接口。课程记录管理归类，版本保存正文、附件和发布状态。
import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, UsePipes } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { PageDto } from '../organization/organization.dto';
import {
  CourseListDto, CourseRevisionDto, CreateCourseDto, CreateCourseVersionDto, SaveCourseDraftDto, UnpublishCourseVersionDto, UpdateCourseDto,
} from './course.dto';
import { EltdCourseService } from './course.service';

@Controller('api/v1')
@UsePipes(eltdValidation)
export class EltdCourseController {
  constructor(private readonly work: OrganizationTransactions, private readonly courses: EltdCourseService) {}

  // GET /api/v1/courses。按分类、状态和关键词分页读取课程目录。
  @Get('courses')
  async list(@Headers('authorization') auth: string | undefined, @Query() query: CourseListDto) {
    return success(await this.work.run(auth, false, (access) => this.courses.list(access, query)));
  }

  // POST /api/v1/courses。创建课程基础记录，并校验分类可用性。
  @Post('courses')
  async create(@Headers('authorization') auth: string | undefined, @Body() dto: CreateCourseDto) {
    return success(await this.work.run(auth, true, (access) => this.courses.create(access, dto)));
  }

  // GET /api/v1/courses/:id。读取课程基础信息，供课程详情和版本界面使用。
  @Get('courses/:id')
  async get(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.courses.get(access, id)));
  }

  // PATCH /api/v1/courses/:id。调整课程标题、所属分类或状态。
  @Patch('courses/:id')
  async update(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: UpdateCourseDto) {
    return success(await this.work.run(auth, true, (access) => this.courses.update(access, id, dto)));
  }

  // GET /api/v1/courses/:id/versions。查询指定课程中调用者有权读取的版本。
  @Get('courses/:id/versions')
  async versions(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.courses.versions(access, id, query)));
  }

  // POST /api/v1/courses/:id/versions。新建草稿，或从同一课程的已有版本复制。
  @Post('courses/:id/versions')
  async createVersion(
    @Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: CreateCourseVersionDto,
  ) {
    return success(await this.work.run(auth, true, (access) => this.courses.createVersion(access, id, dto)));
  }

  // GET /api/v1/course-versions/:id。读取指定课程版本，草稿和历史版本按相应权限开放。
  @Get('course-versions/:id')
  async version(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.courses.version(access, id)));
  }

  // PUT /api/v1/course-versions/:id/draft。提交修订号、正文和附件 ID，由 Service 执行并发和文件校验。
  @Put('course-versions/:id/draft')
  async saveDraft(
    @Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: SaveCourseDraftDto,
  ) {
    return success(await this.work.run(auth, true, (access) => this.courses.saveDraft(access, id, dto)));
  }

  // POST /api/v1/course-versions/:id/publish。发布当前修订的草稿，使其可被新模板或计划引用。
  @Post('course-versions/:id/publish')
  @HttpCode(200)
  async publish(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: CourseRevisionDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.courses.publish(access, id, dto.revision, requestId)), requestId);
  }

  // POST /api/v1/course-versions/:id/unpublish。填写原因下架指定版本，历史引用处理由 Service 决定。
  @Post('course-versions/:id/unpublish')
  @HttpCode(200)
  async unpublish(
    @Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: UnpublishCourseVersionDto,
  ) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.courses.unpublish(access, id, dto, requestId)), requestId);
  }
}
