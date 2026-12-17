import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisCacheService } from './redis-cache.service';

const VERSION_KEY = 'dashboard:version';

// 集中管理看板数据键，让查询和业务写入使用同一套缓存版本。
@Injectable()
export class DashboardCacheService {
  constructor(private readonly cache: RedisCacheService) {}

  async currentKey(day: string) {
    if (!this.cache.enabled) return null;
    let version = await this.cache.get(VERSION_KEY);
    if (!version) {
      await this.cache.setVersion(VERSION_KEY, randomUUID(), true);
      // 重新读取实际写入的版本，兼容其他实例先完成初始化的情况。
      version = await this.cache.get(VERSION_KEY);
    }
    // 近 7 天统计按自然日滚动，跨天后读取新日期的数据键。
    return version ? `dashboard:data:${day}:${version}` : null;
  }

  // 写库提交后切换版本。在途查询只能回填旧键，旧键会自行过期。
  async invalidate() {
    if (this.cache.enabled) await this.cache.setVersion(VERSION_KEY, randomUUID());
  }

  async read<T>(key: string): Promise<T | null> {
    const cached = await this.cache.get(key);
    if (!cached) return null;
    try {
      const value = JSON.parse(cached);
      const { stats, charts } = value ?? {};
      if (stats && charts &&
          [stats.totalCourses, stats.publishedCourses, stats.totalStudents, stats.activeStudents].every(Number.isFinite) &&
          [charts.enrollment, charts.activity, charts.statusDist, charts.categoryDist].every(Array.isArray)) {
        return value as T;
      }
    } catch {
      // JSON 无法解析时按缓存未命中处理，由 MySQL 重新生成看板数据。
    }
    return null;
  }

  async write(key: string, value: unknown, ttlSeconds: number) {
    // 查询耗时超过缓存期限时，跳过这次回填。
    if (ttlSeconds > 0) await this.cache.set(key, JSON.stringify(value), ttlSeconds);
  }
}
