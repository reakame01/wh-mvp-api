import type {
  AuditAction,
  AuditEntityType,
} from '../../domain/audit/audit-action';
import type { Role } from '../../domain/auth/role';

export interface AuditEntry {
  actor: { userId: string; role: Role } | null;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}
