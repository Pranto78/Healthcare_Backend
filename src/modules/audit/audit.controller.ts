import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/auth.decorators.js';
import { PageQuery, toSkipTake } from '../../common/pagination.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@ApiTags('audit')
@Roles('ADMIN')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'Read the audit log, newest first' })
  async list(@Query() query: PageQuery) {
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        include: {
          actor: { select: { id: true, fullName: true, role: true } },
        },
        omit: { actorId: true },
        orderBy: { id: 'desc' },
        ...toSkipTake(query),
      }),
      this.prisma.auditLog.count(),
    ]);
    // JSON has no BigInt, so the ID travels as text.
    const items = rows.map((row) => ({
      ...row,
      id: row.id.toString(),
    }));
    return { items, total, page: query.page, pageSize: query.pageSize };
  }
}
