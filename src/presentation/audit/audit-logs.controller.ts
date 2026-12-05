import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { GetAuditLogUseCase } from '../../application/audit/get-audit-log.use-case';
import { ListAuditLogsUseCase } from '../../application/audit/list-audit-logs.use-case';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto';

@Controller('audit-logs')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AuditLogsController {
  constructor(
    private readonly listAuditLogs: ListAuditLogsUseCase,
    private readonly getAuditLog: GetAuditLogUseCase,
  ) {}

  @Get()
  @RequirePermissions('audit:read')
  list(@Query() query: ListAuditLogsQueryDto) {
    return this.listAuditLogs.execute(query);
  }

  @Get(':id')
  @RequirePermissions('audit:read')
  get(@Param('id') id: string) {
    return this.getAuditLog.execute(id);
  }
}
