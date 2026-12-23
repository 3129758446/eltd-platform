import { ArgumentMetadata, ParseUUIDPipe, ValidationPipe } from '@nestjs/common';
import { apiError } from '../auth/auth.errors';

const invalidRequest = () => apiError(422, 'VALIDATION_FAILED', '请求字段不符合要求');

class CanonicalUuidPipe extends ParseUUIDPipe {
  async transform(value: string, metadata: ArgumentMetadata) {
    return (await super.transform(value, metadata)).toLowerCase();
  }
}

export const canonicalId = new CanonicalUuidPipe({ exceptionFactory: invalidRequest });
export const eltdValidation = new ValidationPipe({
  transform: true, whitelist: true, forbidNonWhitelisted: true, exceptionFactory: invalidRequest,
});
