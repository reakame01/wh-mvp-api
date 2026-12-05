import { Prisma } from '@prisma/client';
import type { AuditActor } from '../src/application/audit/audit-entry';
import { Role } from '../src/domain/auth/role';
import { PrismaCustomerRepository } from '../src/infrastructure/master-data/prisma-customer.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('customers repository (integration)', () => {
  const prisma = new PrismaService();
  const customers = new PrismaCustomerRepository(prisma);
  const runId = `cus-${Date.now()}`;
  let actor: AuditActor;

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@customers.test`,
        passwordHash: 'not-used',
        fullName: 'Customer fixture',
        role: 'Manager',
      },
    });
    actor = { userId: user.id, role: Role.Manager };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('searches without case, keeps inactive customers out, and pages within this run', async () => {
    await customers.create(
      { code: `${runId}-SIAM`, name: 'Siam Retail' },
      actor,
    );
    await customers.create(
      { code: `${runId}-OTHER`, name: 'Other Shop' },
      actor,
    );
    const closed = await customers.create(
      {
        code: `${runId}-SIAM-OLD`,
        name: 'Closed shop',
      },
      actor,
    );
    await customers.update(closed.id, { isActive: false }, actor);

    const active = await customers.list({
      page: 1,
      pageSize: 20,
      search: `${runId}-siam`,
      isActive: true,
      sort: 'code:asc',
    });
    expect(active.total).toBe(1);
    expect(active.items.map((item) => item.code)).toEqual([`${runId}-SIAM`]);

    const page = await customers.list({
      page: 1,
      pageSize: 1,
      search: runId,
      sort: 'code:asc',
    });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
    expect(page.items[0].code).toBe(`${runId}-OTHER`);
  });

  it('reports model Customer when a duplicate code hits the unique index', async () => {
    const code = `${runId}-DUP`;
    await customers.create({ code, name: 'First' }, actor);
    const duplicate = customers.create({ code, name: 'Second' }, actor);
    await expect(duplicate).rejects.toBeInstanceOf(
      Prisma.PrismaClientKnownRequestError,
    );
    const error = await duplicate.catch((caught: unknown) => caught);
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
      throw error;
    }
    expect(error.code).toBe('P2002');
    const modelName =
      error.meta !== null &&
      typeof error.meta === 'object' &&
      'modelName' in error.meta
        ? error.meta.modelName
        : undefined;
    expect(modelName).toBe('Customer');
  });
});
