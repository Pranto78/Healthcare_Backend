import { validateEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgresql://user:hunter2@localhost:5432/app',
  APP_ORIGIN: 'http://localhost:3000',
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  CRON_SECRET: 'a-long-enough-secret',
};

describe('validateEnv', () => {
  it('accepts valid values and fills the defaults', () => {
    expect(validateEnv(valid)).toMatchObject({
      EMAIL_MODE: 'simulated',
      PORT: 4000,
    });
  });

  it('lists every missing variable at once', () => {
    expect(() => validateEnv({})).toThrow(
      /DATABASE_URL[^]*APP_ORIGIN[^]*ENCRYPTION_KEY[^]*CRON_SECRET/,
    );
  });

  it.each([
    ['DATABASE_URL', 'mysql://localhost/app'],
    ['APP_ORIGIN', 'http://localhost:3000/'],
    ['APP_ORIGIN', 'localhost'],
    ['ENCRYPTION_KEY', 'too-short'],
    ['CRON_SECRET', 'short'],
    ['EMAIL_MODE', 'sometimes'],
    ['EMAIL_MODE', 'live'],
    ['PORT', 'abc'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => validateEnv({ ...valid, [name]: value })).toThrow(
      name === 'EMAIL_MODE' && value === 'live' ? 'EMAIL_API_KEY' : name,
    );
  });

  it('never prints a value', () => {
    const run = () => validateEnv({ ...valid, CRON_SECRET: 'tiny-secret' });
    expect(run).toThrow();
    try {
      run();
    } catch (error) {
      expect(String(error)).not.toMatch(/hunter2|tiny-secret/);
    }
  });
});
