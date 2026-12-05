import type { AuditActor } from '../../application/audit/audit-entry';
import type { RequestUser } from '../auth/decorators/current-user.decorator';

export function toAuditActor(user: RequestUser): AuditActor {
  return { userId: user.userId, role: user.role };
}
