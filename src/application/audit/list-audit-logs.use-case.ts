import { Inject, Injectable } from '@nestjs/common';
import { AuditInvalidFilterError } from '../../domain/audit/audit.errors';
import type { AuditLogView } from '../../domain/audit/audit-log';
import {
  buildPageMeta,
  normalizePageQuery,
  type PagedResult,
} from '../../domain/master-data/pagination';
import {
  AUDIT_LOG_REPOSITORY,
  type AuditLogRepositoryPort,
} from './ports/audit-log.repository.port';

export type ListAuditLogsInput = {
  page?: number;
  pageSize?: number;
  entityType?: string;
  entityId?: string;
  actorUserId?: string;
  action?: string;
  requestId?: string;
  from?: Date;
  to?: Date;
  sort?: string;
};

function present(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

@Injectable()
export class ListAuditLogsUseCase {
  constructor(
    @Inject(AUDIT_LOG_REPOSITORY)
    private readonly auditLogs: AuditLogRepositoryPort,
  ) {}

  async execute(input: ListAuditLogsInput): Promise<PagedResult<AuditLogView>> {
    if (input.from && input.to && input.from.getTime() >= input.to.getTime()) {
      throw new AuditInvalidFilterError('from must be earlier than to');
    }
    const { page, pageSize } = normalizePageQuery(input.page, input.pageSize);
    const { items, total } = await this.auditLogs.list({
      page,
      pageSize,
      entityType: present(input.entityType),
      entityId: present(input.entityId),
      actorUserId: present(input.actorUserId),
      action: present(input.action),
      requestId: present(input.requestId),
      from: input.from,
      to: input.to,
      sort: input.sort,
    });
    return { data: items, meta: buildPageMeta(page, pageSize, total) };
  }
}
