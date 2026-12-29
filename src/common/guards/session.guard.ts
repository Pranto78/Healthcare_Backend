import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { SessionService } from '../../modules/auth/session.service.js';
import {
  ALLOW_TEMPORARY_PASSWORD,
  type AuthRequest,
  IS_PUBLIC,
} from '../auth.decorators.js';

/** Closes every route to people who are not logged in, unless it is `@Public()`. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      return true;
    }

    const http = context.switchToHttp();
    const req = http.getRequest<AuthRequest>();
    const user = await this.sessions.authenticate(
      req,
      http.getResponse<Response>(),
    );
    if (!user) {
      throw new UnauthorizedException({
        code: 'NOT_LOGGED_IN',
        message: 'Please log in to continue.',
      });
    }
    if (
      user.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(
        ALLOW_TEMPORARY_PASSWORD,
        targets,
      )
    ) {
      throw new ForbiddenException({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'Choose a new password to continue.',
      });
    }
    req.user = user;
    return true;
  }
}
