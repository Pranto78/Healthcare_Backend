import {
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Role } from '../generated/prisma/client.js';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  branchId: string | null;
  mustChangePassword: boolean;
}

export type AuthRequest = Request & { user?: AuthUser };

export const IS_PUBLIC = 'isPublic';
export const RAW_UPLOAD = 'rawUpload';
export const ROLES = 'roles';
export const ALLOW_TEMPORARY_PASSWORD = 'allowTemporaryPassword';

/** Opens a route to people who are not logged in. Every other route is closed. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Limits a route to these roles. Without it, any logged-in user may enter. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

/** Keeps a route open to a user who still has to replace a temporary password. */
export const AllowTemporaryPassword = () =>
  SetMetadata(ALLOW_TEMPORARY_PASSWORD, true);

/** The body is a file. Other sites cannot send this type without permission. */
export const RawUpload = () => SetMetadata(RAW_UPLOAD, true);

export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthRequest>().user,
);
