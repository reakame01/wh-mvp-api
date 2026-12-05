import { PrismaAuditLogRepository } from '../src/infrastructure/audit/prisma-audit-log.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('audit log repository (integration)', () => {
  const prisma = new PrismaService();
  const repo = new PrismaAuditLogRepository(prisma);
  const runId = `alr-${Date.now()}`;
  const pageEntityId = `${runId}-page`;
  const t1 = new Date('2026-12-01T00:00:00.000Z');
  const t2 = new Date('2026-12-02T00:00:00.000Z');
  const t3 = new Date('2026-12-03T00:00:00.000Z');

  let userId = '';
  const ids = {
    early: `${runId}-1`,
    middle: `${runId}-2`,
    late: `${runId}-3`,
    other: `${runId}-other`,
    anon: `${runId}-anon`,
  };

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@audit.test`,
        passwordHash: 'unused-for-audit-read-test',
        fullName: 'Audit Read Tester',
        role: 'Admin',
        isActive: true,
      },
    });
    userId = user.id;

    await prisma.auditLog.create({
      data: {
        id: ids.early,
        occurredAt: t1,
        actorUserId: userId,
        actorRole: 'Manager',
        action: 'CATEGORY_CREATED',
        entityType: 'CATEGORY',
        entityId: pageEntityId,
        requestId: `${runId}-req`,
        after: { name: 'Early' },
      },
    });
    await prisma.auditLog.create({
      data: {
        id: ids.middle,
        occurredAt: t2,
        actorUserId: userId,
        actorRole: 'Manager',
        action: 'CATEGORY_UPDATED',
        entityType: 'CATEGORY',
        entityId: pageEntityId,
        metadata: { note: 'mid' },
      },
    });
    await prisma.auditLog.create({
      data: {
        id: ids.late,
        occurredAt: t3,
        actorUserId: userId,
        actorRole: 'Manager',
        action: 'CATEGORY_CREATED',
        entityType: 'CATEGORY',
        entityId: pageEntityId,
      },
    });
    await prisma.auditLog.create({
      data: {
        id: ids.other,
        occurredAt: t2,
        actorUserId: userId,
        actorRole: 'Manager',
        action: 'PRODUCT_CREATED',
        entityType: 'PRODUCT',
        entityId: `${runId}-sku`,
      },
    });
    await prisma.auditLog.create({
      data: {
        id: ids.anon,
        occurredAt: t2,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'AUTH',
        metadata: { email: 'nobody@example.test', reason: 'UNKNOWN_EMAIL' },
      },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('filters by entity id, type, actor, action, and request id', async () => {
    const byEntity = await repo.list({
      page: 1,
      pageSize: 20,
      entityId: pageEntityId,
    });
    expect(byEntity.total).toBe(3);
    expect(byEntity.items.map((item) => item.id).sort()).toEqual(
      [ids.early, ids.middle, ids.late].sort(),
    );

    const byType = await repo.list({
      page: 1,
      pageSize: 100,
      entityType: 'PRODUCT',
    });
    expect(byType.items.every((item) => item.entityType === 'PRODUCT')).toBe(
      true,
    );
    expect(byType.items.some((item) => item.id === ids.other)).toBe(true);

    const byActor = await repo.list({
      page: 1,
      pageSize: 20,
      actorUserId: userId,
    });
    expect(byActor.total).toBe(4);
    expect(byActor.items.every((item) => item.actor?.userId === userId)).toBe(
      true,
    );

    const byAction = await repo.list({
      page: 1,
      pageSize: 20,
      action: 'CATEGORY_UPDATED',
      entityId: pageEntityId,
    });
    expect(byAction.items.map((item) => item.id)).toEqual([ids.middle]);

    const byRequest = await repo.list({
      page: 1,
      pageSize: 20,
      requestId: `${runId}-req`,
    });
    expect(byRequest.items.map((item) => item.id)).toEqual([ids.early]);
  });

  it('includes the from instant and excludes the to instant', async () => {
    const page = await repo.list({
      page: 1,
      pageSize: 20,
      entityId: pageEntityId,
      from: t2,
      to: t3,
    });
    expect(page.items.map((item) => item.id)).toEqual([ids.middle]);
  });

  it('returns the second page and the full total', async () => {
    const page = await repo.list({
      page: 2,
      pageSize: 1,
      entityId: pageEntityId,
      sort: 'occurredAt:asc',
    });
    expect(page.total).toBe(3);
    expect(page.items.map((item) => item.id)).toEqual([ids.middle]);
  });

  it('keeps rows at and after from when to is omitted', async () => {
    const page = await repo.list({
      page: 1,
      pageSize: 20,
      entityId: pageEntityId,
      from: t2,
      sort: 'occurredAt:asc',
    });
    expect(page.items.map((item) => item.id)).toEqual([ids.middle, ids.late]);
  });

  it('falls back to newest first when the sort direction is unknown', async () => {
    const page = await repo.list({
      page: 1,
      pageSize: 1,
      entityId: pageEntityId,
      sort: 'occurredAt:sideways',
    });
    expect(page.items.map((item) => item.id)).toEqual([ids.late]);
  });

  it('sorts newest first, including when the sort field is unknown', async () => {
    const newestFirst = await repo.list({
      page: 1,
      pageSize: 20,
      entityId: pageEntityId,
      sort: 'occurredAt:desc',
    });
    expect(newestFirst.items.map((item) => item.id)).toEqual([
      ids.late,
      ids.middle,
      ids.early,
    ]);

    const fallback = await repo.list({
      page: 1,
      pageSize: 1,
      entityId: pageEntityId,
      sort: 'name:asc',
    });
    expect(fallback.items.map((item) => item.id)).toEqual([ids.late]);
  });

  it('returns the actor email, and null when the row has no actor', async () => {
    const withActor = await repo.findById(ids.early);
    expect(withActor?.actor).toEqual({
      userId,
      email: `${runId}@audit.test`,
      role: 'Manager',
    });
    expect(withActor?.after).toEqual({ name: 'Early' });
    expect(withActor?.before).toBeNull();

    const anon = await repo.findById(ids.anon);
    expect(anon?.actor).toBeNull();
    expect(anon?.metadata).toEqual({
      email: 'nobody@example.test',
      reason: 'UNKNOWN_EMAIL',
    });

    expect(await repo.findById(`${runId}-missing`)).toBeNull();
  });
});
