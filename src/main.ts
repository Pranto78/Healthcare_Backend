import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { setupApp } from './app.setup.js';
import type { Env } from './config/env.js';

const app = await NestFactory.create(AppModule);
setupApp(app);
await app.init();
const config = app.get<ConfigService<Env, true>>(ConfigService);
// Not awaited: Vercel starts the server only after this file has loaded, so
// waiting for it here would block every request for ever.
void app.listen(config.get('PORT', { infer: true }));
