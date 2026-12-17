import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EltdDatabaseService } from './database/eltd-database.service';

@Controller('health')
export class EltdHealthController {
  constructor(private readonly database: EltdDatabaseService) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() {
    return { code: 0, msg: 'success', data: { status: 'UP' }, requestId: randomUUID() };
  }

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
