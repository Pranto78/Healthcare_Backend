import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import {
  AppointmentsController,
  QueueController,
} from './appointments.controller.js';
import { AppointmentsService } from './appointments.service.js';
import { QueueService } from './queue.service.js';

@Module({
  imports: [NotificationsModule],
  controllers: [AppointmentsController, QueueController],
  providers: [AppointmentsService, QueueService],
})
export class AppointmentsModule {}
