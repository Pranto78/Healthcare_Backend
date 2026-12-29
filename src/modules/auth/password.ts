import { applyDecorators } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { IsByteLength, IsString, MinLength } from 'class-validator';

const COST = 12;

export const hashPassword = (password: string) => bcrypt.hash(password, COST);

let dummyHash: Promise<string> | undefined;

/**
 * With no account there is no hash to check, so a dummy one is checked instead.
 * Otherwise the faster answer would show which emails have an account.
 */
export async function verifyPassword(
  password: string,
  hash: string | undefined,
): Promise<boolean> {
  dummyHash ??= hashPassword('no-account-has-this-password');
  const matches = await bcrypt.compare(password, hash ?? (await dummyHash));
  return hash !== undefined && matches;
}

/** 72 bytes is all that bcrypt reads; a longer password would be cut silently. */
export const IsNewPassword = () =>
  applyDecorators(
    IsString(),
    MinLength(10, { message: 'Use at least 10 characters for the password' }),
    IsByteLength(0, 72, { message: 'The password is too long' }),
  );
