import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AuthUser,
  CurrentUser,
  Roles,
} from '../../common/auth.decorators.js';
import {
  BookDto,
  CallNextDto,
  ListAppointmentsQuery,
  QUEUE_ACTIONS,
  type QueueAction,
  QueueActionDto,
  QueueQuery,
  RescheduleDto,
  VersionDto,
} from './appointments.dto.js';
import { AppointmentsService } from './appointments.service.js';
import { QueueService } from './queue.service.js';

const ACTIONS = Object.fromEntries(
  QUEUE_ACTIONS.map((action) => [action, action]),
);

@ApiTags('appointments')
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Roles('ADMIN', 'RECEPTIONIST', 'DOCTOR')
  @Get()
  @ApiOperation({ summary: 'Visits, limited to own branch or own patients' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListAppointmentsQuery) {
    return this.appointments.list(user, query);
  }

  @Roles('PATIENT')
  @Get('mine')
  @ApiOperation({ summary: 'Own visits' })
  mine(@CurrentUser() user: AuthUser) {
    return this.appointments.mine(user);
  }

  @Roles('PATIENT', 'ADMIN', 'RECEPTIONIST')
  @Post()
  @ApiOperation({ summary: 'Book a free slot' })
  book(@CurrentUser() user: AuthUser, @Body() dto: BookDto) {
    return this.appointments.book(user, dto);
  }

  @Roles('PATIENT', 'ADMIN', 'RECEPTIONIST')
  @Post(':id/reschedule')
  @HttpCode(200)
  @ApiOperation({ summary: 'Move a visit to another free slot' })
  reschedule(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleDto,
  ) {
    return this.appointments.reschedule(user, id, dto);
  }

  @Roles('PATIENT', 'ADMIN', 'RECEPTIONIST')
  @Post(':id/cancel')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancel a visit' })
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { version }: VersionDto,
  ) {
    return this.appointments.cancel(user, id, version);
  }
}

@ApiTags('queue')
@Controller('queue')
export class QueueController {
  constructor(private readonly queue: QueueService) {}

  @Roles('ADMIN', 'RECEPTIONIST', 'DOCTOR')
  @Get()
  @ApiOperation({ summary: "Today's queue of one doctor in one branch" })
  today(@CurrentUser() user: AuthUser, @Query() query: QueueQuery) {
    return this.queue.today(user, query);
  }

  @Roles('PATIENT')
  @Get('mine')
  @ApiOperation({ summary: 'Own place in the queue today' })
  mine(@CurrentUser() user: AuthUser) {
    return this.queue.mine(user);
  }

  @Roles('ADMIN', 'RECEPTIONIST', 'DOCTOR')
  @Post('call-next')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Finish the current visit and call the next person',
  })
  callNext(@CurrentUser() user: AuthUser, @Body() dto: CallNextDto) {
    return this.queue.callNext(user, dto);
  }

  @Roles('ADMIN', 'RECEPTIONIST', 'DOCTOR')
  @Post(':id/:action')
  @HttpCode(200)
  @ApiOperation({ summary: 'check-in, skip, return, no-show or complete' })
  act(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action', new ParseEnumPipe(ACTIONS)) action: QueueAction,
    @Body() dto: QueueActionDto,
  ) {
    return this.queue.act(user, id, action, dto);
  }
}
