import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

/**
 * Slice 7.2 schema invariants against real PostgreSQL.
 * Rows stay in the table: the append-only trigger rejects DELETE.
 */
describe('audit log schema (integration)', () => {
  const prisma = new PrismaService();
  const runId = `aud-${Date.now()}`;

  let userId = '';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@audit.test`,
        passwordHash: 'unused-for-audit-schema-test',
        fullName: 'Audit Schema Tester',
        role: 'Admin',
        isActive: true,
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('sets occurred_at when a complete row is inserted', async () => {
    await prisma.$executeRaw`
      INSERT INTO audit_logs (
        id, actor_user_id, actor_role, action, entity_type, entity_id
      ) VALUES (
        ${runId},
        ${userId},
        CAST(${'Manager'} AS "Role"),
        'USER_CREATED',
        'USER',
        ${runId}
      )
    `;
    const rows = await prisma.$queryRaw<Array<{ occurred_at: Date | null }>>`
      SELECT occurred_at FROM audit_logs WHERE id = ${runId}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.occurred_at).toBeInstanceOf(Date);
  });

  it('rejects UPDATE with AUDIT_LOG_IMMUTABLE', async () => {
    await expect(
      prisma.$executeRaw`
        UPDATE audit_logs SET action = 'USER_CREATED' WHERE id = ${runId}
      `,
    ).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
  });

  it('rejects DELETE with AUDIT_LOG_IMMUTABLE and keeps the row', async () => {
    await expect(
      prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${runId}`,
    ).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM audit_logs WHERE id = ${runId}
    `;
    expect(rows).toHaveLength(1);
  });

  it('rejects an actor user id without an actor role', async () => {
    await expect(
      prisma.$executeRaw`
        INSERT INTO audit_logs (id, actor_user_id, action, entity_type)
        VALUES (${`${runId}-half`}, ${userId}, 'USER_CREATED', 'USER')
      `,
    ).rejects.toThrow(/audit_logs_actor_pair_check/);
  });
});
