// 导入演示组织和培训资源的脚本入口，复用业务服务并保留幂等检查。
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { recordAudit } from '../common/audit';
import { OrganizationAccess } from '../organization/organization-access';
import { OrganizationService } from '../organization/organization.service';
import { EltdCourseCategoryService } from '../resources/course-category.service';
import { EltdCourseService } from '../resources/course.service';
import { TemplateService } from '../training/template.service';
import { createEltdDataSource, loadEltdEnv } from './config';
import { categories, courses, demoName, departments, employees, positions, templates } from './demo-data';

const batchId = '69e976e2-0678-464b-92af-fb05af3344c2';
const action = 'IMPORT_DEMO_DATA';
const resourceType = 'DEMO_SEED';
const company = demoName('星桥软件');

// 按部门、岗位、员工、课程和模板之间的依赖顺序导入演示数据。
async function importDemo(access: OrganizationAccess, requestId: string) {
  const organization = new OrganizationService();
  const categoryService = new EltdCourseCategoryService();
  const courseService = new EltdCourseService();
  const templateService = new TemplateService();

  const root = await organization.createDepartment(access, { name: company, parentId: null });
  const departmentIds = new Map<string, string>();
  const positionIds = new Map<string, string>();
  const categoryIds = new Map<string, string>();
  const courseVersions = new Map<string, { id: string; title: string }>();

  for (const [key, name] of Object.entries(departments)) {
    const department = await organization.createDepartment(access, { name, parentId: root.id });
    departmentIds.set(key, department.id);
  }
  for (const [key, name] of Object.entries(positions)) {
    const position = await organization.createPosition(access, { code: `DEMO-${key}`, name: demoName(name) });
    positionIds.set(key, position.id);
  }
  for (const [employeeNo, displayName, department, position] of employees) {
    await organization.createEmployee(access, {
      employeeNo, displayName, deptId: departmentIds.get(department)!, positionId: positionIds.get(position)!,
    });
  }
  for (const [key, name] of Object.entries(categories)) {
    const category = await categoryService.create(access, { name: demoName(name) });
    categoryIds.set(key, category.id);
  }
  for (const [key, sample] of Object.entries(courses)) {
    const title = demoName(sample.title);
    const course = await courseService.create(access, { title, categoryId: categoryIds.get(sample.category)! });
    const version = await courseService.createVersion(access, course.id, {});
    const saved = await courseService.saveDraft(access, version.id, {
      revision: version.revision,
      title,
      summary: sample.topics[0],
      content: sample.topics.map((topic, index) => `${index + 1}. ${topic}`).join('\n\n'),
      estimatedMinutes: sample.minutes,
      fileIds: [],
    });
    const published = await courseService.publish(access, version.id, saved.revision, requestId);
    courseVersions.set(key, published);
  }
  for (const sample of templates) {
    const reading = sample.courses.map((key, index) => {
      const version = courseVersions.get(key)!;
      return {
        id: randomUUID(), title: version.title, courseVersionId: version.id,
        sortOrder: index + 1, type: 'READ' as const,
      };
    });
    const draft = await templateService.importDraft(access, {
      name: demoName(sample.name),
      positionId: positionIds.get(sample.position)!,
      description: '星桥软件岗位培养样例，包含阅读与实践验收任务。',
      stages: [{
        id: randomUUID(), title: '岗位基础与交付实践', sortOrder: 1, suggestedDays: sample.days,
        tasks: [...reading, {
          id: randomUUID(), title: sample.practice, sortOrder: reading.length + 1, type: 'PRACTICE',
          instructions: sample.instructions, acceptanceCriteria: sample.acceptanceCriteria,
        }],
      }],
    });
    await templateService.publish(access, draft.versionId, draft.revision, requestId);
  }
  return {
    company,
    departments: departmentIds.size + 1,
    positions: positionIds.size,
    employees: employees.length,
    categories: categoryIds.size,
    courses: courseVersions.size,
    templates: templates.length,
  };
}

// 检查目标环境和演示导入条件，再开启业务事务并在结束后关闭连接。
async function main() {
  loadEltdEnv();
  const host = process.env.ELTD_MYSQL_HOST?.trim();
  const database = process.env.ELTD_MYSQL_DATABASE?.trim() ?? '';
  const localHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if ((!localHost || process.env.NODE_ENV === 'production') && !/^eltd_platform_db_demo(?:_|$)/.test(database)) {
    throw new Error('非本地或生产模式只允许导入到 eltd_platform_db_demo 或带该前缀的独立演示库');
  }
  const actor = process.env.ELTD_DEMO_ACTOR?.trim() || 'admin';
  const source = await createEltdDataSource().initialize();
  try {
    if (await source.showMigrations()) throw new Error('请先执行 ELTD 数据库迁移');
    const counts = await source.transaction(async (tx) => {
      // 与组织维护共享写锁，两个导入进程也只能提交一次同一批次。
      await tx.query('SELECT id FROM organization_write_lock WHERE id = 1 FOR UPDATE');
      const [user]: { id: string }[] = await tx.query(
        "SELECT id FROM users WHERE username = ? AND status = 'ACTIVE'", [actor],
      );
      if (!user) throw new Error('未找到已启用的管理员，请初始化本地管理员或设置 ELTD_DEMO_ACTOR');
      const access = new OrganizationAccess(tx, user.id);
      if (!await access.hasSystemAdmin()) throw new Error('ELTD_DEMO_ACTOR 必须是有全局范围的系统管理员');

      const [previous] = await tx.query(
        'SELECT id FROM audit_logs WHERE resource_type = ? AND resource_id = ? AND action = ? LIMIT 1',
        [resourceType, batchId, action],
      );
      if (previous) return null;
      const [root] = await tx.query('SELECT id FROM departments WHERE parent_id IS NULL AND name = ? LIMIT 1', [company]);
      if (root) throw new Error(`已存在同名部门 ${company}，请检查数据或使用独立演示库`);

      const requestId = randomUUID();
      const imported = await importDemo(access, requestId);
      // 批次记录与业务数据一起提交，重跑保留后台已编辑的演示数据。
      await recordAudit(access, requestId, action, resourceType, batchId, imported);
      return imported;
    });
    if (!counts) {
      console.log(`数据库 ${database} 已导入星桥软件演示数据，本次跳过。`);
      return;
    }
    console.log(`数据库 ${database} 已导入${counts.company}，共 ${counts.departments} 个部门、${counts.positions} 个岗位、`
      + `${counts.employees} 名员工、${counts.categories} 个课程分类、${counts.courses} 门课程和 ${counts.templates} 套培养模板。`);
  } finally {
    await source.destroy();
  }
}

void main().catch((error: unknown) => {
  // 数据库错误可能包含 SQL 与参数，命令行只输出错误类别。
  if (typeof error === 'object' && error && 'code' in error) {
    console.error('演示数据导入失败，错误类别', error.code);
  } else {
    console.error(error instanceof Error ? error.message : '演示数据导入失败');
  }
  process.exitCode = 1;
});
