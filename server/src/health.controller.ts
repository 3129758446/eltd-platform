// 提供存活和就绪探针，分别用于判断进程是否在线及数据库是否可用。
import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EltdDatabaseService } from './database/eltd-database.service';

@Controller('health')
export class EltdHealthController {
  constructor(private readonly database: EltdDatabaseService) {}

  // GET /health/live。检查应用进程能否响应，不访问数据库。
  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() {
    return { code: 0, msg: 'success', data: { status: 'UP' }, requestId: randomUUID() };
  }

  // GET /health/ready。检查数据库连通性和迁移记录，供部署与健康检查使用。
  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    if (!await this.database.isReady()) {
      throw new ServiceUnavailableException({
        code: 50301,
        msg: 'ELTD 数据库未就绪',
        data: { reason: 'DEPENDENCY_UNAVAILABLE' },
        requestId: randomUUID(),
      });
    }
    return this.live();
  }
}
