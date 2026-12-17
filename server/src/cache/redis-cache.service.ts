import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createClient } from 'redis';

// 集中管理 Redis 连接、键前缀和超时。缓存故障时，调用方可以回源 MySQL。
@Injectable()
export class RedisCacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisCacheService.name);
  private client?: ReturnType<typeof createClient>;
  private prefix = '';
  private retryAfter = 0;
  private lastWarning = 0;

  // 表示已配置 Redis 客户端。命令执行前还会检查连接是否就绪。
  get enabled() {
    return this.client !== undefined;
  }

  onModuleInit() {
    const url = process.env.REDIS_URL?.trim();
    if (!url) return;
    const prefix = process.env.REDIS_KEY_PREFIX?.trim();
    if (!prefix) {
      this.logger.warn('缺少 REDIS_KEY_PREFIX 配置，已停用 Redis 缓存。');
      return;
    }
    try {
      const client = createClient({ url, disableOfflineQueue: true, socket: { connectTimeout: 1000 } });
      this.client = client;
      this.prefix = `${prefix}:`;
      client.on('error', (error: Error) => this.warnUnavailable(error));
      // 后台建立连接。即使 Redis 暂时不可用，应用也可以使用 MySQL 启动。
      void client.connect().catch((error: unknown) => this.warnUnavailable(error));
    } catch (error) {
      this.warnUnavailable(error);
    }
  }

  onModuleDestroy() {
    if (this.client?.isOpen) this.client.destroy();
  }

  get(key: string): Promise<string | null> {
    return this.run(null, (client) => client.get(this.prefix + key));
  }

  set(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    return this.run(false, async (client) => (await client.setEx(this.prefix + key, ttlSeconds, value)) === 'OK');
  }

  // 版本键长期保留。首次初始化使用 NX，避免覆盖其他实例已经写入的版本。
  async setVersion(key: string, value: string, onlyIfMissing = false): Promise<boolean> {
    const saved = await this.run(false,
      async (client) => (await client.set(this.prefix + key, value, onlyIfMissing ? { NX: true } : undefined)) === 'OK');
    if (!saved && !onlyIfMissing) this.warn('Redis 看板缓存失效操作失败，旧数据将按有效期过期。');
    return saved;
  }

  private async run<T>(fallback: T, operation: (client: NonNullable<typeof this.client>) => Promise<T>): Promise<T> {
    const client = this.client;
    if (!client?.isReady || Date.now() < this.retryAfter) return fallback;

    // 限制请求等待 Redis 的时间。超时后短暂跳过缓存，让后续请求直接回源。
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('等待 Redis 命令响应超时。')), 100);
    });
    try {
      return await Promise.race([operation(client), deadline]);
    } catch (error) {
      this.retryAfter = Date.now() + 1000;
      this.warnUnavailable(error);
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  private warnUnavailable(error: unknown) {
    this.warn(`Redis 缓存暂不可用，错误类型为 ${error instanceof Error ? error.name : '未知错误'}。`);
  }

  private warn(message: string) {
    // 故障期间限制告警频率，避免每次缓存读取都刷屏。
    if (Date.now() - this.lastWarning < 30_000) return;
    this.lastWarning = Date.now();
    this.logger.warn(message);
  }
}
