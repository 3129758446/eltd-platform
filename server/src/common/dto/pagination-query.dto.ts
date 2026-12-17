// 文件作用：复用分页查询 DTO，负责把 page/pageSize 从 query string 转成数字并限制合理范围。
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

function toOptionalNumber(value: unknown) {
  if (value === '' || value === null || value === undefined) {
    return undefined;
  }

  return Number(value);
}

export class PaginationQueryDto {
  @IsOptional()
  // 作用：未提供页码时使用默认分页，其余值转换后校验。
  @Transform(({ value }) => toOptionalNumber(value))
  @IsInt({ message: '分页参数不合法' })
  @Min(1, { message: '分页参数不合法' })
  page?: number;

  @IsOptional()
  // 作用：限制每页记录数。
  @Transform(({ value }) => toOptionalNumber(value))
  @IsInt({ message: '分页参数不合法' })
  @Min(1, { message: '分页参数不合法' })
  @Max(100, { message: '分页参数不合法' })
  pageSize?: number;
}
