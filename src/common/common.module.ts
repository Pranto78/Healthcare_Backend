import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit/audit.service.js';
import { RateLimitService } from './rate-limit/rate-limit.service.js';

@Global()
@Module({
  providers: [AuditService, RateLimitService],
  exports: [AuditService, RateLimitService],
})
export class CommonModule {}
