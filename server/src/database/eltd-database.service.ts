// 管理连接池的延迟初始化、就绪检查和关闭流程。
import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ELTD_MIGRATIONS_TABLE } from './config';

@Injectable()
export class EltdDatabaseService implements OnApplicationShutdown {
  private initialization?: Promise<DataSource>;

  constructor(private readonly source: DataSource) {}

  // 并发调用共享同一次数据库连接初始化，供请求和 Worker 复用。
  initialize() {
    if (this.initialization) return this.initialization;
    if (this.source.isInitialized) return Promise.resolve(this.source);

    this.initialization = this.source.initialize().finally(() => {
      this.initialization = undefined;
    });
    return this.initialization;
  }

  // 检查连接和迁移记录，仅在所需迁移已完成时报告就绪。
  async isReady() {
    try {
      const source = await this.initialize();
      await source.query('SELECT 1');
      if (source.migrations.length === 0) return true;

      // 就绪检查只读。缺少迁移表或存在待执行迁移时返回未就绪。
      const applied: { name: string }[] = await source.query(
        `SELECT name FROM \`${ELTD_MIGRATIONS_TABLE}\``,
      );
      const names = new Set(applied.map(({ name }) => name));
      return source.migrations.every(({ name, constructor }) => names.has(name ?? constructor.name));
    } catch {
      return false;
    }
  }

  // 等待初始化结束并释放已建立的连接池。
  async onApplicationShutdown() {
    await this.initialization?.catch(() => undefined);
    if (this.source.isInitialized) await this.source.destroy();
  }
}
