import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // Migrations need the direct address; Neon's pooled one cannot run them safely.
  // `prisma generate` needs no database, so a missing value is allowed here.
  datasource: { url: process.env.DIRECT_URL ?? '' },
});
