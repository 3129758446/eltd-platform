// 统一输出服务端的异常响应，内部异常在日志里关联请求 ID。
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Response } from 'express';
import { apiError } from './auth.errors';

@Catch()
export class EltdExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(EltdExceptionFilter.name);

  // 保留已规范的业务错误，将其他异常转换为统一响应。
  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload = exception.getResponse();
      if (typeof payload === 'object' && 'requestId' in payload) {
        response.status(status).json(payload);
        return;
      }
      const reason = status === 404 ? 'NOT_FOUND' : 'VALIDATION_FAILED';
      const message = status === 404 ? '资源不存在' : '请求无法处理';
      response.status(status).json(apiError(status, reason, message).getResponse());
      return;
    }
    // SQL 错误经常内嵌参数；服务端仅记录类型及关联请求 ID。
    const error = apiError(500, 'INTERNAL_ERROR', '服务暂时无法处理请求');
    const payload = error.getResponse() as { requestId: string };
    this.logger.error(`${payload.requestId} ${exception instanceof Error ? exception.name : 'UnknownError'}`);
    response.status(500).json(payload);
  }
}
