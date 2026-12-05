import type { Role } from '../auth/role';

export type AuditActorView = {
  userId: string;
  email: string;
  role: Role;
};

export type AuditLogView = {
  id: string;
  occurredAt: Date;
  actor: AuditActorView | null;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
};
