import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { RAW_UPLOAD } from '../auth.decorators.js';
import type { Env } from '../../config/env.js';

const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Blocks cross-site forgery: a changing request must come from our own site.
 * Public routes are checked too, so nobody can be logged in by another site.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  private readonly origin: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly reflector: Reflector,
  ) {
    this.origin = config.get('APP_ORIGIN', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (READ_ONLY.has(req.method)) return true;

    if (req.headers.origin !== this.origin) {
      throw new ForbiddenException({
        code: 'WRONG_ORIGIN',
        message: 'This request did not come from our website.',
      });
    }
    const isUpload = this.reflector.get<boolean>(
      RAW_UPLOAD,
      context.getHandler(),
    );
    const type = isUpload ? 'application/octet-stream' : 'application/json';
    if (req.headers['content-type'] && !req.is(type)) {
      throw new UnsupportedMediaTypeException({
        code: 'WRONG_BODY_TYPE',
        message: `Send the request body as ${type}.`,
      });
    }
    return true;
  }
}
