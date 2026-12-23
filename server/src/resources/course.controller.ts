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

  @Get('courses')
  async list(@Headers('authorization') auth: string | undefined, @Query() query: CourseListDto) {
    return success(await this.work.run(auth, false, (access) => this.courses.list(access, query)));
  }

  @Post('courses')
  async create(@Headers('authorization') auth: string | undefined, @Body() dto: CreateCourseDto) {
    return success(await this.work.run(auth, true, (access) => this.courses.create(access, dto)));
  }

  @Get('courses/:id')
  async get(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.courses.get(access, id)));
  }

  @Patch('courses/:id')
  async update(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: UpdateCourseDto) {
    return success(await this.work.run(auth, true, (access) => this.courses.update(access, id, dto)));
  }

  @Get('courses/:id/versions')
  async versions(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Query() query: PageDto) {
    return success(await this.work.run(auth, false, (access) => this.courses.versions(access, id, query)));
  }

  @Post('courses/:id/versions')
  async createVersion(
    @Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: CreateCourseVersionDto,
  ) {
    return success(await this.work.run(auth, true, (access) => this.courses.createVersion(access, id, dto)));
  }

  @Get('course-versions/:id')
  async version(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string) {
    return success(await this.work.run(auth, false, (access) => this.courses.version(access, id)));
  }

  @Put('course-versions/:id/draft')
  async saveDraft(
    @Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: SaveCourseDraftDto,
  ) {
    return success(await this.work.run(auth, true, (access) => this.courses.saveDraft(access, id, dto)));
  }

  @Post('course-versions/:id/publish')
  @HttpCode(200)
  async publish(@Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: CourseRevisionDto) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.courses.publish(access, id, dto.revision, requestId)), requestId);
  }

  @Post('course-versions/:id/unpublish')
  @HttpCode(200)
  async unpublish(
    @Headers('authorization') auth: string | undefined, @Param('id', canonicalId) id: string, @Body() dto: UnpublishCourseVersionDto,
  ) {
    const requestId = randomUUID();
    return success(await this.work.run(auth, true, (access) => this.courses.unpublish(access, id, dto, requestId)), requestId);
  }
}
