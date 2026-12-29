import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Fixed values, so the tests do not depend on a local .env file.
    env: {
      DATABASE_URL: 'postgresql://test:test@localhost:1/test',
      APP_ORIGIN: 'http://localhost:3000',
      ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
      CRON_SECRET: 'test-only-cron-secret',
    },
  },
});
