import { Inject, Injectable } from '@nestjs/common';
import { AuditLogNotFoundError } from '../../domain/audit/audit.errors';
import type { AuditLogView } from '../../domain/audit/audit-log';
import {
  AUDIT_LOG_REPOSITORY,
  type AuditLogRepositoryPort,
} from './ports/audit-log.repository.port';

@Injectable()
export class GetAuditLogUseCase {
  constructor(
    @Inject(AUDIT_LOG_REPOSITORY)
    private readonly auditLogs: AuditLogRepositoryPort,
  ) {}

  async execute(id: string): Promise<AuditLogView> {
    const found = await this.auditLogs.findById(id);
    if (!found) {
      throw new AuditLogNotFoundError();
    }
    return found;
  }
}
