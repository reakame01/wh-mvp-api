import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { CreatePurchaseOrderUseCase } from '../src/application/inbound/create-purchase-order.use-case';
import { RecordGoodsReceiptUseCase } from '../src/application/inbound/record-goods-receipt.use-case';
import { SubmitPurchaseOrderUseCase } from '../src/application/inbound/submit-purchase-order.use-case';
import {
  InboundInvalidTransitionError,
  InboundOverReceiptError,
} from '../src/domain/inbound/inbound.errors';
import { PrismaGoodsReceiptRepository } from '../src/infrastructure/inbound/prisma-goods-receipt.repository';
import { PrismaPurchaseOrderRepository } from '../src/infrastructure/inbound/prisma-purchase-order.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('goods receipt over-receipt race (integration)', () => {
  const prisma = new PrismaService();
  const purchaseOrders = new PrismaPurchaseOrderRepository(prisma);
  const receipts = new PrismaGoodsReceiptRepository(prisma);
  const createPurchaseOrder = new CreatePurchaseOrderUseCase(purchaseOrders);
  const submitPurchaseOrder = new SubmitPurchaseOrderUseCase(purchaseOrders);
  const recordGoodsReceipt = new RecordGoodsReceiptUseCase(receipts);
  const runId = `race-${Date.now()}`;

  let userId = '';
  let supplierId = '';
  let productId = '';
  let locationId = '';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@over-receipt-race.test`,
        passwordHash: 'unused-for-over-receipt-race-test',
        fullName: 'Over Receipt Race',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const supplier = await prisma.supplier.create({
      data: { code: `SUP-${runId}`.slice(0, 32), name: 'Race Supplier' },
    });
    supplierId = supplier.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Race Category' },
    });
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'Race Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Race Warehouse' },
    });
    const location = await prisma.location.create({
      data: { warehouseId: warehouse.id, code: 'BIN-1', name: 'Race Bin' },
    });
    locationId = location.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('lets one of two overlapping receipts post and rejects the other as over-receipt', async () => {
    const order = await orderedPurchase(`${runId}-partial`, '10');
    const outcome = await race(order, '6', 'partial');

    expect(outcome.posted).toHaveLength(1);
    expect(outcome.posted[0].replayed).toBe(false);
    expect(outcome.failures).toHaveLength(1);
    expect(outcome.failures[0]).toBeInstanceOf(InboundOverReceiptError);
    await expectPostedOnce(
      order.id,
      '6.0000',
      'PARTIALLY_RECEIVED',
      outcome.loserKey,
    );
  });

  it('lets one receipt take the last unit and rejects the other because the order is received', async () => {
    const order = await orderedPurchase(`${runId}-last`, '1');
    const outcome = await race(order, '1', 'last');

    expect(outcome.posted).toHaveLength(1);
    expect(outcome.posted[0].replayed).toBe(false);
    expect(outcome.failures).toHaveLength(1);
    expect(outcome.failures[0]).toBeInstanceOf(InboundInvalidTransitionError);
    await expectPostedOnce(order.id, '1.0000', 'RECEIVED', outcome.loserKey);
  });

  it('posts both receipts when the two quantities add up to the ordered quantity', async () => {
    const before = await prisma.stockBalance.findUnique({
      where: { productId_locationId: { productId, locationId } },
    });
    const beforeOnHand = before?.onHand ?? new Prisma.Decimal(0);
    const order = await orderedPurchase(`${runId}-exact`, '10');
    const outcome = await race(order, '5', 'exact');

    expect(outcome.failures).toHaveLength(0);
    expect(outcome.posted).toHaveLength(2);
    expect(outcome.posted.every((posted) => posted.replayed === false)).toBe(
      true,
    );

    const purchaseOrder = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: { lines: true, goodsReceipts: { include: { lines: true } } },
    });
    expect(purchaseOrder.status).toBe('RECEIVED');
    expect(purchaseOrder.lines[0].receivedQty.toFixed(4)).toBe('10.0000');
    expect(purchaseOrder.goodsReceipts).toHaveLength(2);
    const lineIds = purchaseOrder.goodsReceipts.flatMap((receipt) =>
      receipt.lines.map((line) => line.id),
    );
    const movements = await prisma.stockMovement.findMany({
      where: { goodsReceiptLineId: { in: lineIds } },
    });
    expect(movements).toHaveLength(2);
    const postedQty = movements.reduce(
      (sum, movement) => sum.add(movement.quantityDelta),
      new Prisma.Decimal(0),
    );
    expect(postedQty.toFixed(4)).toBe('10.0000');
    const balance = await prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: { productId, locationId } },
    });
    expect(balance.onHand.sub(beforeOnHand).toFixed(4)).toBe('10.0000');
    expect(balance.reserved.toFixed(4)).toBe('0.0000');
  });

  async function orderedPurchase(key: string, orderedQty: string) {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: key,
    });
    await submitPurchaseOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
    return created.order;
  }

  async function race(
    order: { id: string; lines: Array<{ id: string }> },
    quantityReceived: string,
    label: string,
  ) {
    const keys = [`${runId}-${label}-a`, `${runId}-${label}-b`];
    const settled = await Promise.allSettled(
      keys.map((idempotencyKey) =>
        recordGoodsReceipt.execute({
          purchaseOrderId: order.id,
          lines: [
            {
              purchaseOrderLineId: order.lines[0].id,
              locationId,
              quantityReceived,
            },
          ],
          actor: { userId: userId, role: Role.Staff },
          idempotencyKey,
        }),
      ),
    );
    const loserIndex = settled.findIndex(
      (result) => result.status === 'rejected',
    );
    return {
      posted: settled.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      ),
      failures: settled.flatMap((result) =>
        result.status === 'rejected' ? [result.reason as unknown] : [],
      ),
      loserKey: loserIndex === -1 ? undefined : keys[loserIndex],
    };
  }

  async function expectPostedOnce(
    purchaseOrderId: string,
    receivedQty: string,
    status: string,
    loserKey: string | undefined,
  ) {
    const purchaseOrder = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: purchaseOrderId },
      include: { lines: true, goodsReceipts: { include: { lines: true } } },
    });
    expect(purchaseOrder.status).toBe(status);
    expect(purchaseOrder.lines[0].receivedQty.toFixed(4)).toBe(receivedQty);
    expect(purchaseOrder.goodsReceipts).toHaveLength(1);
    const receiptLineId = purchaseOrder.goodsReceipts[0].lines[0].id;
    const movements = await prisma.stockMovement.findMany({
      where: { goodsReceiptLineId: receiptLineId },
    });
    expect(movements).toHaveLength(1);
    expect(movements[0].type).toBe('RECEIPT');
    expect(movements[0].quantityDelta.toFixed(4)).toBe(receivedQty);
    expect(loserKey).toBeDefined();
    expect(
      await prisma.goodsReceipt.count({
        where: { createdByUserId: userId, idempotencyKey: loserKey },
      }),
    ).toBe(0);
  }
});
