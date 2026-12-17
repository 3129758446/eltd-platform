import { Global, Module } from '@nestjs/common';
import { DashboardCacheService } from './dashboard-cache.service';
import { RedisCacheService } from './redis-cache.service';

// 根模块注册一次，权限、看板及写入看板数据的模块共用同一个 Redis 客户端。
@Global()
@Module({
  providers: [RedisCacheService, DashboardCacheService],
  exports: [RedisCacheService, DashboardCacheService],
})
export class RedisCacheModule {}
