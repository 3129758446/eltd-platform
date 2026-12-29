// 为业务接口提供统一的字段校验和路由 UUID 规范化。权限范围由业务服务判断。
import { ArgumentMetadata, ParseUUIDPipe, ValidationPipe } from '@nestjs/common';
import { apiError } from '../auth/auth.errors';

const invalidRequest = () => apiError(422, 'VALIDATION_FAILED', '请求字段不符合要求');

class CanonicalUuidPipe extends ParseUUIDPipe {
  // 校验 URL 中的 UUID，并统一为小写，便于数据库匹配与授权比较。
  async transform(value: string, metadata: ArgumentMetadata) {
    return (await super.transform(value, metadata)).toLowerCase();
  }
}

export const canonicalId = new CanonicalUuidPipe({ exceptionFactory: invalidRequest });
// 启用 DTO 转换及字段白名单，将非法入参统一报告为校验失败。
export const eltdValidation = new ValidationPipe({
  transform: true, whitelist: true, forbidNonWhitelisted: true, exceptionFactory: invalidRequest,
});
