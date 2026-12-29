import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  AllowTemporaryPassword,
  type AuthUser,
  CurrentUser,
  Public,
} from '../../common/auth.decorators.js';
import { ChangePasswordDto, LoginDto, RegisterDto } from './auth.dto.js';
import { AuthService, type LoginResult } from './auth.service.js';
import { SessionService } from './session.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Log in and receive the session cookie' })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthUser> {
    return this.startSession(res, await this.auth.login(dto));
  }

  @Public()
  @Post('register')
  @ApiOperation({ summary: 'Create a patient login' })
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthUser> {
    return this.startSession(res, await this.auth.register(dto));
  }

  // Public, so that logging out also works after the session has ended.
  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'End this session on the server' })
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(this.sessions.readToken(req));
    this.sessions.clearCookie(res);
  }

  @AllowTemporaryPassword()
  @Get('me')
  @ApiOperation({ summary: 'Who is logged in' })
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }

  @AllowTemporaryPassword()
  @Post('change-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Change own password and end all other sessions' })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthUser> {
    return this.startSession(res, await this.auth.changePassword(user, dto));
  }

  private startSession(res: Response, { user, token }: LoginResult): AuthUser {
    this.sessions.setCookie(res, token, user.role);
    return user;
  }
}
