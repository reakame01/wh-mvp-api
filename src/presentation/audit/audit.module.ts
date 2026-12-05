import { Module } from '@nestjs/common';
import { GetAuditLogUseCase } from '../../application/audit/get-audit-log.use-case';
import { ListAuditLogsUseCase } from '../../application/audit/list-audit-logs.use-case';
import { AUDIT_LOG_REPOSITORY } from '../../application/audit/ports/audit-log.repository.port';
import { PrismaAuditLogRepository } from '../../infrastructure/audit/prisma-audit-log.repository';
import { AuthModule } from '../auth/auth.module';
import { AuditLogsController } from './audit-logs.controller';

@Module({
  imports: [AuthModule],
  controllers: [AuditLogsController],
  providers: [
    ListAuditLogsUseCase,
    GetAuditLogUseCase,
    {
      provide: AUDIT_LOG_REPOSITORY,
      useClass: PrismaAuditLogRepository,
    },
  ],
})
export class AuditModule {}
