import type { AuditLogView } from '../../../domain/audit/audit-log';

export const AUDIT_LOG_REPOSITORY = Symbol('AUDIT_LOG_REPOSITORY');

export type AuditLogListQuery = {
  page: number;
  pageSize: number;
  entityType?: string;
  entityId?: string;
  actorUserId?: string;
  action?: string;
  requestId?: string;
  from?: Date;
  to?: Date;
  sort?: string;
};

export interface AuditLogRepositoryPort {
  list(
    query: AuditLogListQuery,
  ): Promise<{ items: AuditLogView[]; total: number }>;
  findById(id: string): Promise<AuditLogView | null>;
}
