import {
  AuditActionEntityMismatchError,
  AuditSecretKeyRejectedError,
} from '../src/domain/audit/audit.errors';
import { Role } from '../src/domain/auth/role';
import type { AuditEntry } from '../src/application/audit/audit-entry';
import { writeAudit } from '../src/infrastructure/audit/write-audit';
import { requestContext } from '../src/infrastructure/observability/request-context';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('writeAudit (integration)', () => {
  const prisma = new PrismaService();
  const runId = `wa-${Date.now()}`;

  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@audit.test`,
        passwordHash: 'unused-for-write-audit-test',
        fullName: 'Write Audit Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  function entry(overrides: Partial<AuditEntry> = {}): AuditEntry {
    return {
      actor: { userId, role: Role.Manager },
      action: 'CATEGORY_CREATED',
      entityType: 'CATEGORY',
      entityId: runId,
      ...overrides,
    };
  }

  it('stores the request id from the current request context', async () => {
    const entityId = `${runId}-ctx`;
    await requestContext.run({ requestId: 'req-a' }, () =>
      prisma.$transaction((tx) =>
        writeAudit(tx, entry({ entityId, after: { name: 'A' } })),
      ),
    );
    const row = await prisma.auditLog.findFirst({ where: { entityId } });
    expect(row?.requestId).toBe('req-a');
  });

  it('stores a null request id outside a request context', async () => {
    const entityId = `${runId}-no-ctx`;
    await prisma.$transaction((tx) => writeAudit(tx, entry({ entityId })));
    const row = await prisma.auditLog.findFirst({ where: { entityId } });
    expect(row?.requestId).toBeNull();
  });

  it('rolls the business write back when the audit insert fails', async () => {
    const code = `${runId}-rb`.slice(0, 32);
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.category.create({ data: { code, name: 'Should roll back' } });
        await writeAudit(
          tx,
          entry({
            actor: { userId: 'missing-user', role: Role.Manager },
            entityId: `${runId}-rb`,
          }),
        );
      }),
    ).rejects.toThrow();
    expect(await prisma.category.findUnique({ where: { code } })).toBeNull();
  });

  it('rolls the business write back when a snapshot holds a secret key', async () => {
    const code = `${runId}-sec`.slice(0, 32);
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.category.create({ data: { code, name: 'Secret' } });
        await writeAudit(
          tx,
          entry({
            entityId: `${runId}-sec`,
            after: { name: 'Secret', passwordHash: 'h' },
          }),
        );
      }),
    ).rejects.toBeInstanceOf(AuditSecretKeyRejectedError);
    expect(await prisma.category.findUnique({ where: { code } })).toBeNull();
    const row = await prisma.auditLog.findFirst({
      where: { entityId: `${runId}-sec` },
    });
    expect(row).toBeNull();
  });

  it('stores omitted snapshots as SQL NULL and round-trips nested JSON', async () => {
    const entityId = `${runId}-json`;
    const after = { nested: { qty: '1.0000' }, lines: [{ sku: 'A' }] };
    await prisma.$transaction((tx) =>
      writeAudit(tx, entry({ entityId, after, metadata: { note: 'ok' } })),
    );
    const flags = await prisma.$queryRaw<
      Array<{ before_is_null: boolean; after_json: unknown }>
    >`
      SELECT ("before" IS NULL) AS before_is_null, "after" AS after_json
      FROM audit_logs WHERE entity_id = ${entityId}
    `;
    expect(flags[0]?.before_is_null).toBe(true);
    expect(flags[0]?.after_json).toEqual(after);
  });

  it('stores a null actor and an explicit null snapshot as SQL NULL', async () => {
    const entityId = `${runId}-anon`;
    await prisma.$transaction((tx) =>
      writeAudit(
        tx,
        entry({
          actor: null,
          action: 'AUTH_LOGIN_FAILED',
          entityType: 'AUTH',
          entityId,
          before: null,
          metadata: { email: 'nobody@example.test', reason: 'UNKNOWN_EMAIL' },
        }),
      ),
    );
    const rows = await prisma.$queryRaw<
      Array<{
        actor_user_id: string | null;
        actor_role: string | null;
        before_is_null: boolean;
      }>
    >`
      SELECT actor_user_id, actor_role, ("before" IS NULL) AS before_is_null
      FROM audit_logs WHERE entity_id = ${entityId}
    `;
    expect(rows[0]).toEqual({
      actor_user_id: null,
      actor_role: null,
      before_is_null: true,
    });
  });

  it('rolls the business write back when the action does not belong to the entity type', async () => {
    const code = `${runId}-mis`.slice(0, 32);
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.category.create({ data: { code, name: 'Mismatch' } });
        await writeAudit(
          tx,
          entry({
            action: 'STOCK_ADJUSTED',
            entityType: 'AUTH',
            entityId: `${runId}-mis`,
          }),
        );
      }),
    ).rejects.toBeInstanceOf(AuditActionEntityMismatchError);
    expect(await prisma.category.findUnique({ where: { code } })).toBeNull();
    expect(
      await prisma.auditLog.findFirst({ where: { entityId: `${runId}-mis` } }),
    ).toBeNull();
  });

  it('keeps the actor role copied at write time', async () => {
    const entityId = `${runId}-role`;
    await prisma.$transaction((tx) => writeAudit(tx, entry({ entityId })));
    await prisma.user.update({
      where: { id: userId },
      data: { role: 'Staff' },
    });
    const row = await prisma.auditLog.findFirst({ where: { entityId } });
    expect(row?.actorRole).toBe('Manager');
  });
});
