// 提供课程分类的查询、新建和编辑入口，后端事务内核对资源权限。
import { Body, Controller, Get, Headers, Param, Patch, Post, Query, UsePipes } from '@nestjs/common';
import { success } from '../auth/auth.errors';
import { canonicalId, eltdValidation } from '../common/request-validation';
import { OrganizationTransactions } from '../organization/organization-access';
import { ListDto } from '../organization/organization.dto';
import { CreateCourseCategoryDto, UpdateCourseCategoryDto } from './course-category.dto';
import { EltdCourseCategoryService } from './course-category.service';

@Controller('api/v1/course-categories')
@UsePipes(eltdValidation)
export class EltdCourseCategoryController {
  constructor(private readonly work: OrganizationTransactions, private readonly categories: EltdCourseCategoryService) {}

  // GET /api/v1/course-categories。分页读取符合名称和状态筛选的课程分类。
  @Get()
  async list(@Headers('authorization') auth: string | undefined, @Query() query: ListDto) {
    return success(await this.work.run(auth, false, (access) => this.categories.list(access, query)));
  }

  // POST /api/v1/course-categories。创建课程分类。
  @Post()
  async create(@Headers('authorization') auth: string | undefined, @Body() dto: CreateCourseCategoryDto) {
    return success(await this.work.run(auth, true, (access) => this.categories.create(access, dto)));
  }

  // PATCH /api/v1/course-categories/:id。修改分类的名称或启停状态。
  @Patch(':id')
  async update(
    @Headers('authorization') auth: string | undefined,
    @Param('id', canonicalId) id: string,
    @Body() dto: UpdateCourseCategoryDto,
  ) {
    return success(await this.work.run(auth, true, (access) => this.categories.update(access, id, dto)));
  }
}
