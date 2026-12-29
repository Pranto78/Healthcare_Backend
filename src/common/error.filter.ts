import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

export interface ErrorBody {
  statusCode: number;
  code: string;
  message: string;
  requestId: string;
}

/**
 * Turns every error into the same shape. To send a specific code, throw e.g.
 * `new ConflictException({ code: 'SLOT_TAKEN', message: 'That slot was just taken' })`.
 */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorFilter.name);

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const requestId = String(res.locals.requestId ?? '');
    const body: ErrorBody = { ...describe(error), requestId };

    if (body.statusCode >= 500) {
      // req.path, not req.url: a query string may hold patient details.
      this.logger.error(
        `${requestId} ${req.method} ${req.path}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(body.statusCode).json(body);
  }
}

/** Express reports broken JSON or a body that is too large in its own way. */
function isBadBody(error: unknown): error is { statusCode: number } {
  if (!(error instanceof Error) || error instanceof HttpException) return false;
  const { statusCode, type } = error as {
    statusCode?: unknown;
    type?: unknown;
  };
  return (
    typeof statusCode === 'number' &&
    statusCode >= 400 &&
    statusCode < 500 &&
    typeof type === 'string'
  );
}

function describe(error: unknown): Omit<ErrorBody, 'requestId'> {
  if (isBadBody(error)) {
    return {
      statusCode: error.statusCode,
      code: HttpStatus[error.statusCode] ?? 'BAD_REQUEST',
      message: 'The request body could not be read.',
    };
  }
  if (!(error instanceof HttpException)) {
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
    };
  }

  const statusCode = error.getStatus();
  const response = error.getResponse();
  const details = (typeof response === 'object' ? response : {}) as {
    code?: unknown;
    message?: unknown;
  };
  // ValidationPipe sends a list of messages, one per wrong field.
  const isValidation = Array.isArray(details.message);
  return {
    statusCode,
    code:
      typeof details.code === 'string'
        ? details.code
        : isValidation
          ? 'VALIDATION_ERROR'
          : (HttpStatus[statusCode] ?? 'ERROR'),
    message: isValidation
      ? (details.message as string[]).join('; ')
      : typeof details.message === 'string'
        ? details.message
        : error.message,
  };
}
