import { Prisma } from '@prisma/client';
import type { AuditEntry } from '../../application/audit/audit-entry';
import { isActionForEntityType } from '../../domain/audit/audit-action';
import { findSecretKeys } from '../../domain/audit/audit-secret-keys';
import {
  AuditActionEntityMismatchError,
  AuditSecretKeyRejectedError,
} from '../../domain/audit/audit.errors';
import { requestContext } from '../observability/request-context';

function toJson(
  value: Record<string, unknown> | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (value === undefined || value === null) {
    return Prisma.DbNull;
  }
  return value as Prisma.InputJsonValue;
}

/**
 * Inserts one audit row on the caller's transaction.
 * A failure here must abort that transaction; this function does not open its own.
 */
export async function writeAudit(
  tx: Prisma.TransactionClient,
  entry: AuditEntry,
): Promise<void> {
  if (!isActionForEntityType(entry.entityType, entry.action)) {
    throw new AuditActionEntityMismatchError(entry.action, entry.entityType);
  }

  const forbidden = [
    ...findSecretKeys(entry.before),
    ...findSecretKeys(entry.after),
    ...findSecretKeys(entry.metadata),
  ];
  if (forbidden.length > 0) {
    throw new AuditSecretKeyRejectedError(forbidden);
  }

  await tx.auditLog.create({
    data: {
      actorUserId: entry.actor?.userId ?? null,
      actorRole: entry.actor?.role ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      requestId: requestContext.getRequestId(),
      before: toJson(entry.before),
      after: toJson(entry.after),
      metadata: toJson(entry.metadata),
    },
  });
}
