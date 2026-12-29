import { createHash } from 'node:crypto';

export const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/** Short, because it is only used to tell two versions of a file apart. */
export const sha256Bytes = (value: Uint8Array) =>
  createHash('sha256').update(value).digest('hex').slice(0, 16);
