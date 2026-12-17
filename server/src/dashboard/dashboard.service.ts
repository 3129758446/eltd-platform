// 文件作用：工作台业务服务，聚合课程、学员和学习记录统计数据。
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DashboardCacheService } from '../cache/dashboard-cache.service';
import { formatLocalDate } from '../database/date.util';
import { CourseCategoryEntity, CourseEntity, StudentEntity } from '../database/entities';
import { RecentLearningActivityService } from '../database/recent-learning-activity.service';

// 业务写入会主动切换版本。5 分钟主要用于回收旧数据和限制失效失败后的陈旧时间。
const DASHBOARD_CACHE_TTL_SECONDS = 5 * 60;

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(CourseEntity)
    private readonly courseRepository: Repository<CourseEntity>,
    @InjectRepository(CourseCategoryEntity)
    private readonly courseCategoryRepository: Repository<CourseCategoryEntity>,
    @InjectRepository(StudentEntity)
    private readonly studentRepository: Repository<StudentEntity>,
    private readonly recentLearningActivityService: RecentLearningActivityService,
    private readonly dashboardCache: DashboardCacheService,
  ) {}

  // 优先读取当天的共享看板缓存，未命中时回源 MySQL。

  async getDashboard() {
    const day = formatLocalDate(new Date());
    const key = await this.dashboardCache.currentKey(day);
    if (key) {
      const cached = await this.dashboardCache.read<Awaited<ReturnType<DashboardService['queryDashboard']>>>(key);
      if (cached) return cached;
    }

    const startedAt = Date.now();
    const result = await this.queryDashboard();
    // 查询跨过午夜时不回填。回填时扣除查询耗时，从开始查询时计算有效期。
    if (key && day === formatLocalDate(new Date())) {
      const elapsedSeconds = Math.ceil((Date.now() - startedAt) / 1000);
      await this.dashboardCache.write(key, result, DASHBOARD_CACHE_TTL_SECONDS - elapsedSeconds);
    }
    return result;
  }

  // 聚合首页统计卡片、课程状态分布和近 7 天学习活跃度。
  private async queryDashboard() {
    const totalCourses = await this.courseRepository.count();
    const publishedCourses = await this.courseRepository.countBy({ status: 'published' });
    const totalStudents = await this.studentRepository.count();
    const activeStudents = await this.studentRepository.countBy({ status: 'active' });
    const enrollmentRows = await this.courseRepository
      .createQueryBuilder('course')
      .select('course.name', 'name')
      .addSelect('course.student_count', 'value')
      .where('course.status = :status', { status: 'published' })
      .orderBy('course.student_count', 'DESC')
      .limit(8)
      .getRawMany();
    const enrollment = enrollmentRows.map((row: { name: string; value: number | string }) => ({
      name: row.name,
      value: Number(row.value),
    }));
    const activity = await this.recentLearningActivityService.listRecentActivity();
    const statusDist = [
      { name: '活跃学生', value: activeStudents },
      { name: '非活跃学生', value: totalStudents - activeStudents },
    ];
    const categoryRows = await this.courseCategoryRepository
      .createQueryBuilder('category')
      .select('category.name', 'name')
      .addSelect('category.course_count', 'value')
      .where('category.course_count > 0')
      .orderBy('value', 'DESC')
      .getRawMany();
    const categoryDist = categoryRows.map((row: { name: string; value: number | string }) => ({
      name: row.name,
      value: Number(row.value),
    }));

    return {
      stats: { totalCourses, publishedCourses, totalStudents, activeStudents },
      charts: { enrollment, activity, statusDist, categoryDist },
    };
  }

}
