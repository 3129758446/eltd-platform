// 实现课程分类的查询及维护规则，使用资源读取与全组织维护权限约束操作。
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ListFilter, OrganizationAccess, notFound, unique, validate } from '../organization/organization-access';
import { ListDto, Status } from '../organization/organization.dto';
import { CreateCourseCategoryDto, UpdateCourseCategoryDto } from './course-category.dto';

type Category = { id: string; name: string; status: Status };

@Injectable()
export class EltdCourseCategoryService {
  // 在资源读取授权下按关键词和状态分页查询。
  async list(access: OrganizationAccess, query: ListDto) {
    await access.requirePermission('resource:read');
    return new ListFilter(query, ['name']).page<Category>(access.tx, 'id, name, status', 'course_categories', 'name', query);
  }

  // 校验分类维护权限并新增唯一名称的分类。
  async create(access: OrganizationAccess, dto: CreateCourseCategoryDto): Promise<Category> {
    await access.requireAll('resource:category:manage');
    const id = randomUUID();
    await unique(() => access.tx.query('INSERT INTO course_categories (id, name) VALUES (?, ?)', [id, dto.name]),
      '课程分类名称已存在');
    return { id, name: dto.name, status: 'ACTIVE' };
  }

  // 在有权维护的前提下更新分类名称或状态。
  async update(access: OrganizationAccess, id: string, dto: UpdateCourseCategoryDto): Promise<Category> {
    await access.requireAll('resource:category:manage');
    validate(dto.name !== undefined || dto.status !== undefined, '至少提供一个修改字段');
    const [current]: Category[] = await access.tx.query('SELECT id, name, status FROM course_categories WHERE id = ? FOR UPDATE', [id]);
    if (!current) notFound();
    const category = { id, name: dto.name ?? current.name, status: dto.status ?? current.status };
    await unique(() => access.tx.query('UPDATE course_categories SET name = ?, status = ? WHERE id = ?',
      [category.name, category.status, id]), '课程分类名称已存在');
    return category;
  }
}
