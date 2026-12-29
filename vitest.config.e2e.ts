import 'dotenv/config';
import { defineConfig } from 'vitest/config';

/** The tests empty this database, so it must never be the one with real work. */
function testDatabaseUrl(): string {
  const { TEST_DATABASE_URL, DATABASE_URL } = process.env;
  if (TEST_DATABASE_URL) return TEST_DATABASE_URL;
  if (!DATABASE_URL) throw new Error('DATABASE_URL is missing in backend/.env');
  const url = new URL(DATABASE_URL);
  url.pathname = '/healthcare_test';
  return url.href;
}

const url = testDatabaseUrl();
process.env.TEST_DATABASE_URL = url; // read by test/global-setup.ts

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: './test/global-setup.ts',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      DATABASE_URL: url,
      APP_ORIGIN: 'http://localhost:3000',
      ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
      CRON_SECRET: 'test-only-cron-secret',
      EMAIL_MODE: 'simulated',
    },
  },
});
