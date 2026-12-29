// 定义登录和改密的入参形态。账号状态、原密码和登录会话在认证服务中核对。
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

// 校验工号或管理员用户名及密码的请求字段。
export class LoginDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @Length(1, 64)
  username!: string;

  @IsString()
  @Length(1, 128)
  password!: string;
}

// 接收原密码和新密码，应用改密入口的字段长度等约束。
export class ChangePasswordDto {
  @IsString()
  @Length(1, 128)
  oldPassword!: string;

  @IsString()
  @Length(8, 128)
  newPassword!: string;
}
