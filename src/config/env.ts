export interface Env {
  DATABASE_URL: string;
  APP_ORIGIN: string;
  ENCRYPTION_KEY: string;
  CRON_SECRET: string;
  EMAIL_MODE: 'simulated' | 'live';
  EMAIL_API_KEY?: string;
  GROQ_API_KEY?: string;
  PORT: number;
}

/**
 * Runs once at startup. Lists every problem together, and names variables
 * without printing their values, so secrets cannot reach the logs.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const problems: string[] = [];
  const read = (name: string) => {
    const value = raw[name];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const required = (name: string) => {
    const value = read(name);
    if (!value) problems.push(`${name} is missing`);
    return value ?? '';
  };

  const databaseUrl = required('DATABASE_URL');
  if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) {
    problems.push('DATABASE_URL must start with postgresql://');
  }

  const appOrigin = required('APP_ORIGIN');
  if (appOrigin && !isOrigin(appOrigin)) {
    problems.push(
      'APP_ORIGIN must be an address with no path or trailing slash, such as http://localhost:3000',
    );
  }

  const encryptionKey = required('ENCRYPTION_KEY');
  if (encryptionKey && Buffer.from(encryptionKey, 'base64').length !== 32) {
    problems.push('ENCRYPTION_KEY must be 32 bytes in base64');
  }

  const cronSecret = required('CRON_SECRET');
  if (cronSecret && cronSecret.length < 16) {
    problems.push('CRON_SECRET must have at least 16 characters');
  }

  const emailMode = read('EMAIL_MODE') ?? 'simulated';
  if (emailMode !== 'simulated' && emailMode !== 'live') {
    problems.push('EMAIL_MODE must be simulated or live');
  }
  const emailApiKey = read('EMAIL_API_KEY');
  if (emailMode === 'live' && !emailApiKey) {
    problems.push('EMAIL_API_KEY is missing (needed when EMAIL_MODE is live)');
  }

  const port = Number(read('PORT') ?? 4000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    problems.push('PORT must be a number from 1 to 65535');
  }

  if (problems.length) {
    throw new Error(
      `Environment is not valid:\n  - ${problems.join('\n  - ')}\nSee backend/.env.example.`,
    );
  }

  return {
    DATABASE_URL: databaseUrl,
    APP_ORIGIN: appOrigin,
    ENCRYPTION_KEY: encryptionKey,
    CRON_SECRET: cronSecret,
    EMAIL_MODE: emailMode as Env['EMAIL_MODE'],
    EMAIL_API_KEY: emailApiKey,
    GROQ_API_KEY: read('GROQ_API_KEY'),
    PORT: port,
  };
}

function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && url.origin === value;
  } catch {
    return false;
  }
}
