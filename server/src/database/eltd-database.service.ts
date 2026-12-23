import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ELTD_MIGRATIONS_TABLE } from './config';

@Injectable()
export class EltdDatabaseService implements OnApplicationShutdown {
  private initialization?: Promise<DataSource>;

  constructor(private readonly source: DataSource) {}

  initialize() {
    if (this.initialization) return this.initialization;
    if (this.source.isInitialized) return Promise.resolve(this.source);

    this.initialization = this.source.initialize().finally(() => {
      this.initialization = undefined;
    });
    return this.initialization;
  }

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

  async onApplicationShutdown() {
    await this.initialization?.catch(() => undefined);
    if (this.source.isInitialized) await this.source.destroy();
  }
}
