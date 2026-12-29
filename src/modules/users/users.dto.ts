import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
} from 'class-validator';
import { PageQuery } from '../../common/pagination.js';
import { Role } from '../../generated/prisma/client.js';
import { NormalizeEmail, Trim } from '../auth/auth.dto.js';
import { IsNewPassword } from '../auth/password.js';

const ROLES = Object.values(Role);
const STAFF_ROLES = ROLES.filter((role) => role !== 'PATIENT');

export class ListUsersQuery extends PageQuery {
  @IsOptional()
  @IsIn(ROLES)
  role?: Role;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class CreateStaffDto {
  @Trim()
  @IsString()
  @Length(2, 100)
  fullName!: string;

  @NormalizeEmail()
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsIn(STAFF_ROLES, { message: 'Choose a staff role' })
  role!: Role;

  @IsOptional()
  @IsUUID()
  branchId?: string;

  @IsNewPassword()
  temporaryPassword!: string;
}

export class TemporaryPasswordDto {
  @IsNewPassword()
  temporaryPassword!: string;
}

export class UserStatusDto {
  @IsBoolean()
  active!: boolean;
}
