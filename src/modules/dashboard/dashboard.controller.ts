import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AuthUser,
  CurrentUser,
  Roles,
} from '../../common/auth.decorators.js';
import { DashboardService } from './dashboard.service.js';

@ApiTags('dashboard')
@Roles('ADMIN', 'RECEPTIONIST', 'DOCTOR')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @ApiOperation({ summary: 'Live numbers for own branch, own patients or all' })
  summary(@CurrentUser() user: AuthUser) {
    return this.dashboard.summary(user);
  }
}
