import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { CancelSalesOrderUseCase } from '../src/application/outbound/cancel-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../src/application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../src/application/outbound/create-sales-order.use-case';
import { ListSalesOrdersUseCase } from '../src/application/outbound/list-sales-orders.use-case';
import { PrismaSalesOrderRepository } from '../src/infrastructure/outbound/prisma-sales-order.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('sales orders (integration)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaSalesOrderRepository(prisma);
  const createSalesOrder = new CreateSalesOrderUseCase(repository);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(repository);
  const cancelSalesOrder = new CancelSalesOrderUseCase(repository);
  const listSalesOrders = new ListSalesOrdersUseCase(repository);
  const runId = `so-${Date.now()}`;

  let userId = '';
  let customerId = '';
  let warehouseId = '';
  let productId = '';
  let productId2 = '';
  let categoryId = '';
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@sales-order.test`,
        passwordHash: 'unused-for-sales-order-test',
        fullName: 'Sales Order Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const customer = await prisma.customer.create({
      data: { code: `CUS-${runId}`.slice(0, 32), name: 'SO Customer' },
    });
    customerId = customer.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'SO Warehouse' },
    });
    warehouseId = warehouse.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'SO Category' },
    });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}a`.slice(0, 32),
        name: 'SO Widget',
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
    const product2 = await prisma.product.create({
      data: {
        sku: `SKU-${runId}b`.slice(0, 32),
        name: 'SO Gadget',
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId2 = product2.id;
  });

  afterAll(async () => {
    await prisma.salesOrderLine.deleteMany({
      where: { salesOrderId: { in: createdOrderIds } },
    });
    await prisma.salesOrder.deleteMany({
      where: { id: { in: createdOrderIds } },
    });
    await prisma.product.deleteMany({
      where: { id: { in: [productId, productId2] } },
    });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.warehouse.deleteMany({ where: { id: warehouseId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    const auditRows = await prisma.auditLog.count({
      where: { actorUserId: userId },
    });
    if (auditRows === 0) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it('stores a DRAFT with an SO number and ordered line numbers', async () => {
    const movements = await prisma.stockMovement.count();
    const balances = await prisma.stockBalance.count();

    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      requestedShipAt: '2026-12-10T00:00:00.000Z',
      lines: [
        { productId, orderedQty: '3' },
        { productId: productId2, orderedQty: '1.5' },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-create`,
    });
    createdOrderIds.push(created.order.id);

    expect(created.replayed).toBe(false);
    expect(created.order.status).toBe('DRAFT');
    expect(created.order.number).toMatch(/^SO-\d{6}$/);
    expect(created.order.requestedShipAt).toEqual(
      new Date('2026-12-10T00:00:00.000Z'),
    );
    expect(created.order.lines).toEqual([
      expect.objectContaining({
        lineNumber: 1,
        productId,
        orderedQty: '3.0000',
      }),
      expect.objectContaining({
        lineNumber: 2,
        productId: productId2,
        orderedQty: '1.5000',
      }),
    ]);
    expect(await prisma.stockMovement.count()).toBe(movements);
    expect(await prisma.stockBalance.count()).toBe(balances);
  });

  it('returns the same sales order when the key is repeated', async () => {
    const first = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '1.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-replay`,
    });
    createdOrderIds.push(first.order.id);
    const second = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '9.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-replay`,
    });

    expect(second.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(second.order.lines[0].orderedQty).toBe('1.0000');
    const count = await prisma.salesOrder.count({
      where: { createdByUserId: userId, idempotencyKey: `${runId}-replay` },
    });
    expect(count).toBe(1);
  });

  it('assigns distinct numbers to two concurrent creates', async () => {
    const make = (name: string) =>
      createSalesOrder.execute({
        customerId,
        warehouseId,
        lines: [{ productId, orderedQty: '1.0000' }],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-${name}`,
      });

    const [a, b] = await Promise.all([make('conc-a'), make('conc-b')]);
    createdOrderIds.push(a.order.id, b.order.id);

    expect(a.order.number).not.toBe(b.order.number);
    expect(a.order.number).toMatch(/^SO-\d{6}$/);
    expect(b.order.number).toMatch(/^SO-\d{6}$/);
  });

  it('cancels a draft and a confirmed order without touching stock', async () => {
    const movements = await prisma.stockMovement.count();
    const balances = await prisma.stockBalance.count();

    const draft = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '2.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-cancel-draft`,
    });
    createdOrderIds.push(draft.order.id);
    const cancelled = await cancelSalesOrder.execute(draft.order.id, {
      userId,
      role: Role.Staff,
    });
    expect(cancelled.status).toBe('CANCELLED');

    const confirmed = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '2.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-cancel-confirmed`,
    });
    createdOrderIds.push(confirmed.order.id);
    await confirmSalesOrder.execute(confirmed.order.id, {
      userId,
      role: Role.Staff,
    });
    const cancelledConfirmed = await cancelSalesOrder.execute(
      confirmed.order.id,
      { userId, role: Role.Staff },
    );
    expect(cancelledConfirmed.status).toBe('CANCELLED');

    expect(await prisma.stockMovement.count()).toBe(movements);
    expect(await prisma.stockBalance.count()).toBe(balances);
  });

  it('confirms a draft and blocks confirm when a product was deactivated', async () => {
    const ok = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '2.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-confirm-ok`,
    });
    createdOrderIds.push(ok.order.id);
    const confirmed = await confirmSalesOrder.execute(ok.order.id, {
      userId,
      role: Role.Staff,
    });
    expect(confirmed.status).toBe('CONFIRMED');

    const blocked = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId: productId2, orderedQty: '1.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-confirm-blocked`,
    });
    createdOrderIds.push(blocked.order.id);
    await prisma.product.update({
      where: { id: productId2 },
      data: { isActive: false },
    });
    const result = await repository.confirmIfDraft(blocked.order.id, {
      userId,
      role: Role.Staff,
    });
    expect(result).toEqual({ ok: false, reason: 'product_inactive' });
    const stored = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: blocked.order.id },
    });
    expect(stored.status).toBe('DRAFT');
    await prisma.product.update({
      where: { id: productId2 },
      data: { isActive: true },
    });
  });

  it('lets only one of two concurrent confirms win', async () => {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '2.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-confirm-race`,
    });
    createdOrderIds.push(created.order.id);

    const results = await Promise.allSettled([
      confirmSalesOrder.execute(created.order.id, { userId, role: Role.Staff }),
      confirmSalesOrder.execute(created.order.id, { userId, role: Role.Staff }),
    ]);

    const succeeded = results.filter((result) => result.status === 'fulfilled');
    const failed = results.filter((result) => result.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    const stored = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: created.order.id },
    });
    expect(stored.status).toBe('CONFIRMED');
  });

  it('lets only one row win when two creates race with the same key', async () => {
    const make = () =>
      createSalesOrder.execute({
        customerId,
        warehouseId,
        lines: [{ productId, orderedQty: '5.0000' }],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-race-key`,
      });

    const results = await Promise.all([make(), make()]);
    createdOrderIds.push(results[0].order.id);

    expect(results[0].order.id).toBe(results[1].order.id);
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
    const count = await prisma.salesOrder.count({
      where: { createdByUserId: userId, idempotencyKey: `${runId}-race-key` },
    });
    expect(count).toBe(1);
  });

  it('filters the list by status, customer, and number', async () => {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '3.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-list`,
    });
    createdOrderIds.push(created.order.id);

    const listed = await listSalesOrders.execute({
      status: 'DRAFT',
      customerId,
      search: created.order.number,
      page: 1,
      pageSize: 20,
    });

    expect(listed.data.map((row) => row.id)).toContain(created.order.id);
    expect(listed.data.every((row) => row.status === 'DRAFT')).toBe(true);
    expect(listed.data.every((row) => row.customerId === customerId)).toBe(
      true,
    );
    expect(listed.data[0]).not.toHaveProperty('lines');
    expect(listed.meta.page).toBe(1);
  });
});
