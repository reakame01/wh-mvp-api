import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { CancelPurchaseOrderUseCase } from '../src/application/inbound/cancel-purchase-order.use-case';
import { CreatePurchaseOrderUseCase } from '../src/application/inbound/create-purchase-order.use-case';
import { ListPurchaseOrdersUseCase } from '../src/application/inbound/list-purchase-orders.use-case';
import { SubmitPurchaseOrderUseCase } from '../src/application/inbound/submit-purchase-order.use-case';
import { InboundInvalidTransitionError } from '../src/domain/inbound/inbound.errors';
import { PrismaPurchaseOrderRepository } from '../src/infrastructure/inbound/prisma-purchase-order.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('purchase orders (integration)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaPurchaseOrderRepository(prisma);
  const createPurchaseOrder = new CreatePurchaseOrderUseCase(repository);
  const submitPurchaseOrder = new SubmitPurchaseOrderUseCase(repository);
  const cancelPurchaseOrder = new CancelPurchaseOrderUseCase(repository);
  const listPurchaseOrders = new ListPurchaseOrdersUseCase(repository);
  const runId = `po-${Date.now()}`;

  let userId = '';
  let supplierId = '';
  let productId = '';
  let categoryId = '';
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@purchase-order.test`,
        passwordHash: 'unused-for-purchase-order-test',
        fullName: 'Purchase Order Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const supplier = await prisma.supplier.create({
      data: { code: `SUP-${runId}`.slice(0, 32), name: 'PO Supplier' },
    });
    supplierId = supplier.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'PO Category' },
    });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'PO Widget',
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
  });

  afterAll(async () => {
    await prisma.goodsReceipt.deleteMany({
      where: { purchaseOrderId: { in: createdOrderIds } },
    });
    await prisma.purchaseOrderLine.deleteMany({
      where: { purchaseOrderId: { in: createdOrderIds } },
    });
    await prisma.purchaseOrder.deleteMany({
      where: { id: { in: createdOrderIds } },
    });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.supplier.deleteMany({ where: { id: supplierId } });
    const auditRows = await prisma.auditLog.count({
      where: { actorUserId: userId },
    });
    if (auditRows === 0) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it('stores a DRAFT with a PO number and zero received quantity', async () => {
    const movements = await prisma.stockMovement.count();
    const balances = await prisma.stockBalance.count();

    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty: '4' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-create`,
    });
    createdOrderIds.push(created.order.id);

    expect(created.replayed).toBe(false);
    expect(created.order.status).toBe('DRAFT');
    expect(created.order.number).toMatch(/^PO-\d{6,}$/);
    expect(created.order.lines).toEqual([
      expect.objectContaining({
        lineNumber: 1,
        productId,
        orderedQty: '4.0000',
        receivedQty: '0.0000',
      }),
    ]);
    expect(await prisma.stockMovement.count()).toBe(movements);
    expect(await prisma.stockBalance.count()).toBe(balances);
  });

  it('returns the same purchase order when the key is repeated', async () => {
    const first = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty: '1.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-replay`,
    });
    createdOrderIds.push(first.order.id);
    const second = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty: '9.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-replay`,
    });

    expect(second.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(second.order.lines[0].orderedQty).toBe('1.0000');
    const count = await prisma.purchaseOrder.count({
      where: { createdByUserId: userId, idempotencyKey: `${runId}-replay` },
    });
    expect(count).toBe(1);
  });

  it('cancels an ORDERED purchase order that has no goods receipt', async () => {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty: '2.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-cancel`,
    });
    createdOrderIds.push(created.order.id);
    const submitted = await submitPurchaseOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
    const cancelled = await cancelPurchaseOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });

    expect(submitted.status).toBe('ORDERED');
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('rejects cancel after a goods receipt exists', async () => {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty: '2.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-received`,
    });
    createdOrderIds.push(created.order.id);
    await submitPurchaseOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
    await prisma.goodsReceipt.create({
      data: {
        number: `GRN-${runId}`.slice(0, 32),
        purchaseOrderId: created.order.id,
        createdByUserId: userId,
        idempotencyKey: `${runId}-grn`,
      },
    });

    await expect(
      cancelPurchaseOrder.execute(created.order.id, {
        userId,
        role: Role.Staff,
      }),
    ).rejects.toBeInstanceOf(InboundInvalidTransitionError);
    const stored = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: created.order.id },
    });
    expect(stored.status).toBe('ORDERED');
  });

  it('lets only one of two concurrent submits win', async () => {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty: '2.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-race`,
    });
    createdOrderIds.push(created.order.id);

    const results = await Promise.allSettled([
      submitPurchaseOrder.execute(created.order.id, {
        userId,
        role: Role.Staff,
      }),
      submitPurchaseOrder.execute(created.order.id, {
        userId,
        role: Role.Staff,
      }),
    ]);

    const succeeded = results.filter((result) => result.status === 'fulfilled');
    const failed = results.filter((result) => result.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    const stored = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: created.order.id },
    });
    expect(stored.status).toBe('ORDERED');
  });

  it('filters the list by status and number', async () => {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty: '3.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-list`,
    });
    createdOrderIds.push(created.order.id);

    const listed = await listPurchaseOrders.execute({
      status: 'DRAFT',
      search: created.order.number,
      page: 1,
      pageSize: 20,
    });

    expect(listed.data.map((row) => row.id)).toContain(created.order.id);
    expect(listed.data.every((row) => row.status === 'DRAFT')).toBe(true);
    expect(listed.data[0]).not.toHaveProperty('lines');
    expect(listed.meta.page).toBe(1);
  });
});
