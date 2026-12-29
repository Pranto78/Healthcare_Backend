import { inspect } from 'node:util';
import { Prisma } from '../generated/prisma/client.js';

export const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/**
 * True when a named rule in the database refused the change. Prisma has no code
 * of its own for exclusion constraints, so the constraint name is looked up.
 */
export const brokeRule = (error: unknown, constraint: string): boolean =>
  error instanceof Error &&
  error.name.startsWith('PrismaClient') &&
  inspect(error, { depth: 6 }).includes(constraint);
