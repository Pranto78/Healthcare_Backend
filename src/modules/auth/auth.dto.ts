import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { IsNewPassword } from './password.js';

export const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

export const NormalizeEmail = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  );

export class LoginDto {
  @NormalizeEmail()
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254)
  email!: string;

  @IsString()
  @Length(1, 200, { message: 'Enter your password' })
  password!: string;
}

export class RegisterDto {
  @Trim()
  @IsString()
  @Length(2, 100, { message: 'Enter your full name' })
  fullName!: string;

  @NormalizeEmail()
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254)
  email!: string;

  @IsOptional()
  @Trim()
  @Matches(/^\+?[0-9 -]{6,20}$/, { message: 'Enter a valid phone number' })
  phone?: string;

  @IsNewPassword()
  password!: string;
}

export class ChangePasswordDto {
  @IsString()
  @Length(1, 200, { message: 'Enter your current password' })
  currentPassword!: string;

  @IsNewPassword()
  newPassword!: string;
}
