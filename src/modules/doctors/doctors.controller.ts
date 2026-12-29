import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AuthUser,
  CurrentUser,
  Roles,
} from '../../common/auth.decorators.js';
import {
  DoctorProfileDto,
  LeaveDto,
  ScheduleDto,
  SlotsQuery,
} from './doctors.dto.js';
import { DoctorsService } from './doctors.service.js';

@ApiTags('doctors')
@Controller('doctors')
export class DoctorsController {
  constructor(private readonly doctors: DoctorsService) {}

  @Get()
  @ApiOperation({ summary: 'Doctors, their specialty, fee and branches' })
  list() {
    return this.doctors.list();
  }

  @Get(':id/slots')
  @ApiOperation({ summary: 'Slots of one day and whether they are free' })
  slots(@Param('id', ParseUUIDPipe) id: string, @Query() { date }: SlotsQuery) {
    return this.doctors.slots(id, date);
  }

  @Roles('ADMIN')
  @Put(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Change specialty and fee' })
  saveProfile(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DoctorProfileDto,
  ) {
    return this.doctors.saveProfile(user.id, id, dto);
  }

  @Roles('ADMIN', 'DOCTOR')
  @Get(':id/plan')
  @ApiOperation({ summary: 'Weekly hours and coming leave' })
  plan(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.doctors.plan(user, id);
  }

  @Roles('ADMIN', 'DOCTOR')
  @Post(':id/schedules')
  @ApiOperation({ summary: 'Add weekly working hours' })
  addSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScheduleDto,
  ) {
    return this.doctors.addSchedule(user, id, dto);
  }

  @Roles('ADMIN', 'DOCTOR')
  @Delete(':id/schedules/:scheduleId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove weekly working hours' })
  removeSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('scheduleId', ParseUUIDPipe) scheduleId: string,
  ) {
    return this.doctors.removeSchedule(user, id, scheduleId);
  }

  @Roles('ADMIN', 'DOCTOR')
  @Post(':id/leaves')
  @ApiOperation({ summary: 'Add leave and tell every affected patient' })
  addLeave(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LeaveDto,
  ) {
    return this.doctors.addLeave(user, id, dto);
  }

  @Roles('ADMIN', 'DOCTOR')
  @Delete(':id/leaves/:leaveId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove leave' })
  removeLeave(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('leaveId', ParseUUIDPipe) leaveId: string,
  ) {
    return this.doctors.removeLeave(user, id, leaveId);
  }
}
