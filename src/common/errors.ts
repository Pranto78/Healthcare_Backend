import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

export const badRequest = (code: string, message: string) =>
  new BadRequestException({ code, message });
export const conflict = (code: string, message: string) =>
  new ConflictException({ code, message });
export const forbidden = (code: string, message: string) =>
  new ForbiddenException({ code, message });
export const notFound = (what: string) =>
  new NotFoundException({
    code: 'NOT_FOUND',
    message: `${what} was not found.`,
  });

/** Someone else saved first. Their change is kept. */
export const stale = () =>
  conflict(
    'CHANGED_ELSEWHERE',
    'Someone else just changed this. Reload to see the latest version.',
  );
