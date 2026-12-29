import { execFileSync } from 'node:child_process';
import { Client } from 'pg';

/** Makes a new, empty test database with every migration applied. */
export default async function setup() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  const name = url.pathname.slice(1);
  if (!/^[a-z0-9_]+_test$/.test(name)) {
    throw new Error('The test database name must end in _test');
  }

  const server = new URL(url);
  server.pathname = '/postgres';
  const client = new Client({ connectionString: server.href });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${name}`);
  } finally {
    await client.end();
  }

  execFileSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy'],
    { env: { ...process.env, DIRECT_URL: url.href }, stdio: 'pipe' },
  );
}
