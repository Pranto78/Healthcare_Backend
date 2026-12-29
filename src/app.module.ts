import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { CommonModule } from './common/common.module.js';
import { OriginGuard } from './common/guards/origin.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { SessionGuard } from './common/guards/session.guard.js';
import { validateEnv } from './config/env.js';
import { AppointmentsModule } from './modules/appointments/appointments.module.js';
import { BranchesModule } from './modules/branches/branches.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { DoctorsModule } from './modules/doctors/doctors.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { PatientsModule } from './modules/patients/patients.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    CommonModule,
    HealthModule,
    AuthModule,
    UsersModule,
    AuditModule,
    AppointmentsModule,
    BranchesModule,
    DashboardModule,
    DoctorsModule,
    NotificationsModule,
    PatientsModule,
    SettingsModule,
  ],
  // They run in this order on every route.
  providers: [
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
