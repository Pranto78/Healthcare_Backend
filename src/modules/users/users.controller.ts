import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  CreateStaffDto,
  ListUsersQuery,
  TemporaryPasswordDto,
  UserStatusDto,
} from './users.dto.js';
import { UsersService } from './users.service.js';

@ApiTags('users')
@Roles('ADMIN')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List and search users' })
  list(@Query() query: ListUsersQuery) {
    return this.users.list(query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a staff login with a temporary password' })
  create(@CurrentUser() actor: AuthUser, @Body() dto: CreateStaffDto) {
    return this.users.createStaff(actor.id, dto);
  }

  @Post(':id/temporary-password')
  @ApiOperation({
    summary: 'Set a password that must be changed at next login',
  })
  setTemporaryPassword(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TemporaryPasswordDto,
  ) {
    return this.users.setTemporaryPassword(actor.id, id, dto.temporaryPassword);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Turn an account on or off' })
  setActive(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UserStatusDto,
  ) {
    return this.users.setActive(actor.id, id, dto.active);
  }
}
