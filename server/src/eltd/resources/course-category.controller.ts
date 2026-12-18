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

  @Get()
  async list(@Headers('authorization') auth: string | undefined, @Query() query: ListDto) {
    return success(await this.work.run(auth, false, (access) => this.categories.list(access, query)));
  }

  @Post()
  async create(@Headers('authorization') auth: string | undefined, @Body() dto: CreateCourseCategoryDto) {
    return success(await this.work.run(auth, true, (access) => this.categories.create(access, dto)));
  }

  @Patch(':id')
  async update(
    @Headers('authorization') auth: string | undefined,
    @Param('id', canonicalId) id: string,
    @Body() dto: UpdateCourseCategoryDto,
  ) {
    return success(await this.work.run(auth, true, (access) => this.categories.update(access, id, dto)));
  }
}
