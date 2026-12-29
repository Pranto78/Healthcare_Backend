import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString, IsTimeZone, Length } from 'class-validator';
import {
  type AuthUser,
  CurrentUser,
  Roles,
} from '../../common/auth.decorators.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { conflict } from '../../common/errors.js';
import { isUniqueViolation } from '../../prisma/prisma.errors.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Trim } from '../auth/auth.dto.js';

class CreateBranchDto {
  @Trim()
  @IsString()
  @Length(2, 100)
  name!: string;

  @Trim()
  @IsString()
  @Length(2, 200)
  address!: string;

  @IsTimeZone()
  timezone: string = 'Asia/Dhaka';
}

@ApiTags('branches')
@Controller('branches')
export class BranchesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List branches' })
  list() {
    return this.prisma.branch.findMany({ orderBy: { name: 'asc' } });
  }

  @Post()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Add a branch' })
  async create(@CurrentUser() actor: AuthUser, @Body() dto: CreateBranchDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const branch = await tx.branch.create({ data: dto });
        await this.audit.record(tx, {
          actorId: actor.id,
          action: 'BRANCH_CREATED',
          entityType: 'branch',
          entityId: branch.id,
        });
        return branch;
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw conflict(
        'BRANCH_EXISTS',
        'A branch with this name already exists.',
      );
    }
  }
}
