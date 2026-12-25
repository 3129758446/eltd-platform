import { Body, Controller, Get, Header, Headers, HttpCode, HttpException, Inject, Patch, Post, Req, Res, UsePipes, ValidationPipe } from '@nestjs/common';
import { Request, Response } from 'express';
import { ELTD_AUTH_CONFIG, ELTD_REFRESH_COOKIE, EltdAuthConfig } from './auth.config';
import { ChangePasswordDto, LoginDto } from './auth.dto';
import { apiError, success } from './auth.errors';
import { EltdAuthService } from './auth.service';

const authPath = '/api/v1/auth';

@Controller('api/v1/auth')
@UsePipes(new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: () => apiError(422, 'VALIDATION_FAILED', '请求字段不符合要求'),
}))
export class EltdAuthController {
  // 小规模单进程运行时限制登录请求。上线前结合代理的可信客户端地址再做验证。
  private readonly attempts = new Map<string, { count: number; expiresAt: number }>();

  constructor(
    private readonly auth: EltdAuthService,
    @Inject(ELTD_AUTH_CONFIG) private readonly config: EltdAuthConfig,
  ) {}

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async login(@Body() body: LoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.requireOrigin(request);
    this.checkLoginRate(request.ip ?? request.socket.remoteAddress ?? 'unknown');
    const { refreshToken, expiresAt, ...session } = await this.auth.login(body.username, body.password);
    response.cookie(ELTD_REFRESH_COOKIE, refreshToken, { ...this.cookieOptions(), expires: expiresAt });
    return success({ ...session, sessionExpiresAt: expiresAt.toISOString() });
  }

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.requireOrigin(request);
    try {
      const { refreshToken, expiresAt, ...session } = await this.auth.refresh(this.readRefresh(request), request.get('X-ELTD-Account'));
      response.cookie(ELTD_REFRESH_COOKIE, refreshToken, { ...this.cookieOptions(), expires: expiresAt });
      return success({ ...session, sessionExpiresAt: expiresAt.toISOString() });
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 401
        && (error.getResponse() as { data?: { reason?: string } }).data?.reason !== 'SESSION_CHANGED') {
        response.clearCookie(ELTD_REFRESH_COOKIE, this.cookieOptions());
      }
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.requireOrigin(request);
    await this.auth.logout(this.readRefresh(request), request.get('X-ELTD-Account'));
    response.clearCookie(ELTD_REFRESH_COOKIE, this.cookieOptions());
    return success(null);
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  async me(@Headers('authorization') authorization?: string) {
    return success(await this.auth.me(authorization));
  }

  @Patch('password')
  @Header('Cache-Control', 'no-store')
  async changePassword(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: ChangePasswordDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const clearCookie = await this.auth.changePassword(authorization, body.oldPassword, body.newPassword, this.readRefresh(request));
    if (clearCookie) response.clearCookie(ELTD_REFRESH_COOKIE, this.cookieOptions());
    return success(null);
  }

  private requireOrigin(request: Request) {
    if (request.get('origin') !== this.config.webOrigin) {
      throw apiError(403, 'FORBIDDEN', '请求来源未获授权');
    }
  }

  private readRefresh(request: Request) {
    return request.get('cookie')?.split(';').map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith(`${ELTD_REFRESH_COOKIE}=`))
      ?.slice(ELTD_REFRESH_COOKIE.length + 1) ?? '';
  }

  private cookieOptions() {
    return { httpOnly: true, secure: this.config.secureCookies, sameSite: 'lax' as const, path: authPath };
  }

  private checkLoginRate(key: string) {
    const now = Date.now();
    if (this.attempts.size >= 1000) {
      for (const [ip, entry] of this.attempts) {
        if (entry.expiresAt <= now) this.attempts.delete(ip);
      }
    }
    const current = this.attempts.get(key);
    if (!current || current.expiresAt <= now) {
      if (!current && this.attempts.size >= 1000) throw apiError(429, 'RATE_LIMITED', '请求频繁，请稍后重试');
      this.attempts.set(key, { count: 1, expiresAt: now + 60_000 });
    } else if (current.count >= 15) {
      throw apiError(429, 'RATE_LIMITED', '请求频繁，请稍后重试');
    } else {
      current.count += 1;
    }
  }
}
