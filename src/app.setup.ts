import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import {
  contentSecurityPolicy,
  crossOriginOpenerPolicy,
  crossOriginResourcePolicy,
  originAgentCluster,
  referrerPolicy,
  strictTransportSecurity,
  xContentTypeOptions,
  xDnsPrefetchControl,
  xDownloadOptions,
  xFrameOptions,
  xPermittedCrossDomainPolicies,
  xPoweredBy,
  xXssProtection,
} from 'helmet';
import { ErrorFilter } from './common/error.filter.js';
import { requestId } from './common/request-id.js';
import type { Env } from './config/env.js';

/** Shared by main.ts and the tests, so both run the same app. */
export function setupApp(app: INestApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.use(requestId);
  // The same headers as helmet(). Vercel's compiler refuses its default import.
  app.use(
    contentSecurityPolicy(),
    crossOriginOpenerPolicy(),
    crossOriginResourcePolicy(),
    originAgentCluster(),
    referrerPolicy(),
    strictTransportSecurity(),
    xContentTypeOptions(),
    xDnsPrefetchControl(),
    xDownloadOptions(),
    xFrameOptions({ action: 'deny' }),
    xPermittedCrossDomainPolicies(),
    xPoweredBy(),
    xXssProtection(),
  );
  app.use(cookieParser());
  (app as NestExpressApplication).useBodyParser('raw', {
    type: 'application/octet-stream',
    limit: '512kb',
  });
  // Answers hold personal data, so no browser or proxy may keep a copy.
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // The front page of the backend address, so it does not look broken.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path !== '/') return next();
    res.json({ name: 'Healthcare API', health: '/api/health', docs: '/docs' });
  });
  app.enableCors({
    origin: [config.get('APP_ORIGIN', { infer: true })],
    credentials: true,
  });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Healthcare & Diagnostic Center API')
      .setVersion('0.1')
      .build(),
  );
  SwaggerModule.setup('docs', app, document);
}
