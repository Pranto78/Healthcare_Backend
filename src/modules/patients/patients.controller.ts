import {
  Body,
  Controller,
  Get,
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
  CreatePatientDto,
  LinkLoginDto,
  OwnProfileDto,
  SearchPatientsQuery,
  UpdatePatientDto,
} from './patients.dto.js';
import { PatientsService } from './patients.service.js';

@ApiTags('patients')
@Controller('patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Roles('PATIENT')
  @Get('me')
  @ApiOperation({ summary: 'Own medical record' })
  async own(@CurrentUser() user: AuthUser) {
    return { patient: await this.patients.own(user) };
  }

  @Roles('PATIENT')
  @Post('me')
  @ApiOperation({ summary: 'Save own details before the first booking' })
  createOwn(@CurrentUser() user: AuthUser, @Body() dto: OwnProfileDto) {
    return this.patients.createOwn(user, dto);
  }

  @Roles('ADMIN', 'RECEPTIONIST')
  @Get()
  @ApiOperation({ summary: 'Search by name, phone or number, in all branches' })
  search(@Query() query: SearchPatientsQuery) {
    return this.patients.search(query);
  }

  @Roles('ADMIN', 'RECEPTIONIST')
  @Post()
  @ApiOperation({ summary: 'Register a patient' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreatePatientDto) {
    return this.patients.create(user.id, dto);
  }

  @Roles('ADMIN', 'RECEPTIONIST', 'DOCTOR')
  @Get(':id')
  @ApiOperation({ summary: 'Open a patient record (written to the audit log)' })
  open(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.patients.open(user, id);
  }

  @Roles('ADMIN', 'RECEPTIONIST')
  @Put(':id')
  @ApiOperation({ summary: 'Change patient details' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePatientDto,
  ) {
    return this.patients.update(user.id, id, dto);
  }

  @Roles('ADMIN', 'RECEPTIONIST')
  @Post(':id/link-login')
  @ApiOperation({ summary: 'Join a login to this record after an ID check' })
  linkLogin(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { email }: LinkLoginDto,
  ) {
    return this.patients.linkLogin(user.id, id, email);
  }
}
