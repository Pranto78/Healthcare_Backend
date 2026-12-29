import {
  Body,
  ConflictException,
  Controller,
  Get,
  type INestApplication,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { Public } from '../src/common/auth.decorators.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

class NameDto {
  @IsString()
  name!: string;
}

@Public()
@Controller('test')
class TestController {
  @Get('crash')
  crash() {
    throw new Error('password is hunter2');
  }

  @Get('conflict')
  conflict() {
    throw new ConflictException({ code: 'SLOT_TAKEN', message: 'Taken' });
  }

  @Post('name')
  name(@Body() body: NameDto) {
    return body;
  }
}

describe('App (e2e)', () => {
  let app: INestApplication<App>;
  const queryRaw = vi.fn();

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestController],
    })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: queryRaw })
      .compile();
    app = module.createNestApplication({ logger: false });
    setupApp(app);
    await app.init();
  });

  afterAll(() => app.close());

  it('reports a working database', async () => {
    queryRaw.mockResolvedValueOnce([{ ok: 1 }]);
    const res = await request(app.getHttpServer()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
  });

  it('answers 503 when the database is down, without the reason', async () => {
    queryRaw.mockRejectedValueOnce(new Error('connect to secret-host'));
    const res = await request(app.getHttpServer()).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'degraded', database: 'down' });
    expect(res.text).not.toContain('secret-host');
  });

  it('hides internal details of an unexpected error', async () => {
    const res = await request(app.getHttpServer()).get('/api/test/crash');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
      requestId: res.headers['x-request-id'],
    });
  });

  it('answers on the front page', async () => {
    const { body } = await request(app.getHttpServer()).get('/').expect(200);
    expect(body).toMatchObject({ health: '/api/health' });
  });

  it('keeps a specific error code', async () => {
    const res = await request(app.getHttpServer()).get('/api/test/conflict');
    expect(res.body).toMatchObject({
      statusCode: 409,
      code: 'SLOT_TAKEN',
      message: 'Taken',
    });
  });

  it('uses the same shape for an unknown route', async () => {
    const res = await request(app.getHttpServer()).get('/api/nothing');
    expect(res.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });

  it('refuses unknown fields', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/test/name')
      .set('Origin', 'http://localhost:3000')
      .send({ name: 'A', role: 'ADMIN' });
    expect(res.body).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(res.body.message).toContain('role');
  });

  it('answers 400 to broken JSON', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/test/name')
      .set('Origin', 'http://localhost:3000')
      .set('Content-Type', 'application/json')
      .send('{"name":');
    expect(res.body).toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
  });

  it('allows only our own frontend through CORS', async () => {
    const from = (origin: string) =>
      request(app.getHttpServer()).get('/api/nothing').set('Origin', origin);
    const own = await from('http://localhost:3000');
    const other = await from('https://evil.example');
    expect(own.headers['access-control-allow-origin']).toBe(
      'http://localhost:3000',
    );
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves Swagger', async () => {
    const res = await request(app.getHttpServer()).get('/docs-json');
    expect(res.status).toBe(200);
    expect(res.body.paths).toHaveProperty('/api/health');
  });
});
