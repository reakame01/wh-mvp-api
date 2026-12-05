import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { CancelPurchaseOrderUseCase } from '../src/application/inbound/cancel-purchase-order.use-case';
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

describe('goods receipts (integration)', () => {
  const prisma = new PrismaService();
  const purchaseOrders = new PrismaPurchaseOrderRepository(prisma);
  const receipts = new PrismaGoodsReceiptRepository(prisma);
  const createPurchaseOrder = new CreatePurchaseOrderUseCase(purchaseOrders);
  const submitPurchaseOrder = new SubmitPurchaseOrderUseCase(purchaseOrders);
  const cancelPurchaseOrder = new CancelPurchaseOrderUseCase(purchaseOrders);
  const recordGoodsReceipt = new RecordGoodsReceiptUseCase(receipts);
  const runId = `grn-${Date.now()}`;

  let userId = '';
  let supplierId = '';
  let productId = '';
  let categoryId = '';
  let warehouseId = '';
  let locationId = '';
  let emptyLocationId = '';
  const createdOrderIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@goods-receipt.test`,
        passwordHash: 'unused-for-goods-receipt-test',
        fullName: 'Goods Receipt Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const supplier = await prisma.supplier.create({
      data: { code: `SUP-${runId}`.slice(0, 32), name: 'GRN Supplier' },
    });
    supplierId = supplier.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'GRN Category' },
    });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'GRN Widget',
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'GRN Warehouse' },
    });
    warehouseId = warehouse.id;
    const location = await prisma.location.create({
      data: {
        warehouseId,
        code: 'BIN-1',
        name: 'GRN Bin',
      },
    });
    locationId = location.id;
    const empty = await prisma.location.create({
      data: { warehouseId, code: 'BIN-2', name: 'Empty Bin' },
    });
    emptyLocationId = empty.id;
  });

  afterAll(async () => {
    // Posted receipts own immutable stock_movements, so those rows stay.
    const posted = await prisma.goodsReceipt.findMany({
      where: { purchaseOrderId: { in: createdOrderIds } },
      select: { purchaseOrderId: true },
    });
    const postedIds = new Set(posted.map((row) => row.purchaseOrderId));
    const removable = createdOrderIds.filter((id) => !postedIds.has(id));
    await prisma.purchaseOrderLine.deleteMany({
      where: { purchaseOrderId: { in: removable } },
    });
    await prisma.purchaseOrder.deleteMany({ where: { id: { in: removable } } });
    await prisma.$disconnect();
  });

  it('posts a partial receipt into the ledger and the purchase order', async () => {
    const created = await orderedPurchase(`${runId}-partial`, '10');
    const posted = await recordGoodsReceipt.execute({
      purchaseOrderId: created.id,
      lines: [
        {
          purchaseOrderLineId: created.lines[0].id,
          locationId,
          quantityReceived: '4',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-partial-grn`,
    });

    expect(posted.replayed).toBe(false);
    expect(posted.receipt.number).toMatch(/^GRN-\d{6,}$/);
    expect(posted.receipt.purchaseOrderStatus).toBe('PARTIALLY_RECEIVED');
    expect(posted.receipt.lines[0].quantityReceived).toBe('4.0000');

    const line = await prisma.purchaseOrderLine.findUniqueOrThrow({
      where: { id: created.lines[0].id },
    });
    expect(line.receivedQty.toFixed(4)).toBe('4.0000');
    const balance = await prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: { productId, locationId } },
    });
    expect(balance.onHand.toFixed(4)).toBe('4.0000');
    expect(balance.reserved.toFixed(4)).toBe('0.0000');
    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { goodsReceiptLineId: posted.receipt.lines[0].id },
    });
    expect(movement.type).toBe('RECEIPT');
    expect(movement.reasonCode).toBeNull();
    expect(movement.quantityDelta.toFixed(4)).toBe('4.0000');
    expect(movement.idempotencyKey).toBe(
      `grn:${posted.receipt.id}:${posted.receipt.lines[0].lineNumber}`,
    );
  });

  it('marks the purchase order received when the remaining quantity is received', async () => {
    const created = await orderedPurchase(`${runId}-full`, '10');
    await recordGoodsReceipt.execute({
      purchaseOrderId: created.id,
      lines: [
        {
          purchaseOrderLineId: created.lines[0].id,
          locationId,
          quantityReceived: '6',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-full-1`,
    });
    const finished = await recordGoodsReceipt.execute({
      purchaseOrderId: created.id,
      lines: [
        {
          purchaseOrderLineId: created.lines[0].id,
          locationId,
          quantityReceived: '4',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-full-2`,
    });

    expect(finished.receipt.purchaseOrderStatus).toBe('RECEIVED');
  });

  it('rolls back an over-receipt without leaving a zero balance', async () => {
    const created = await orderedPurchase(`${runId}-over`, '2');
    const balancesBefore = await prisma.stockBalance.count({
      where: { productId, locationId: emptyLocationId },
    });
    const movementsBefore = await prisma.stockMovement.count({
      where: {
        createdByUserId: userId,
        productId,
        locationId: emptyLocationId,
      },
    });

    await expect(
      recordGoodsReceipt.execute({
        purchaseOrderId: created.id,
        lines: [
          {
            purchaseOrderLineId: created.lines[0].id,
            locationId: emptyLocationId,
            quantityReceived: '3',
          },
        ],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-over-grn`,
      }),
    ).rejects.toBeInstanceOf(InboundOverReceiptError);

    expect(
      await prisma.goodsReceipt.count({
        where: { idempotencyKey: `${runId}-over-grn` },
      }),
    ).toBe(0);
    expect(
      await prisma.stockMovement.count({
        where: {
          createdByUserId: userId,
          productId,
          locationId: emptyLocationId,
        },
      }),
    ).toBe(movementsBefore);
    expect(
      await prisma.stockBalance.count({
        where: { productId, locationId: emptyLocationId },
      }),
    ).toBe(balancesBefore);
  });

  it('replays the same key without posting stock again', async () => {
    const created = await orderedPurchase(`${runId}-replay`, '5');
    const first = await recordGoodsReceipt.execute({
      purchaseOrderId: created.id,
      lines: [
        {
          purchaseOrderLineId: created.lines[0].id,
          locationId,
          quantityReceived: '1',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-replay-grn`,
    });
    const onHand = (
      await prisma.stockBalance.findUniqueOrThrow({
        where: { productId_locationId: { productId, locationId } },
      })
    ).onHand.toFixed(4);
    const second = await recordGoodsReceipt.execute({
      purchaseOrderId: 'other',
      lines: [
        {
          purchaseOrderLineId: 'other',
          locationId,
          quantityReceived: '5',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-replay-grn`,
    });

    expect(second.replayed).toBe(true);
    expect(second.receipt.id).toBe(first.receipt.id);
    const after = await prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: { productId, locationId } },
    });
    expect(after.onHand.toFixed(4)).toBe(onHand);
  });

  it('rejects a receipt against a draft and a fully received purchase order', async () => {
    const draft = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty: '1' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-draft`,
    });
    createdOrderIds.push(draft.order.id);
    await expect(
      recordGoodsReceipt.execute({
        purchaseOrderId: draft.order.id,
        lines: [
          {
            purchaseOrderLineId: draft.order.lines[0].id,
            locationId,
            quantityReceived: '1',
          },
        ],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-draft-grn`,
      }),
    ).rejects.toBeInstanceOf(InboundInvalidTransitionError);

    const received = await orderedPurchase(`${runId}-closed`, '1');
    await recordGoodsReceipt.execute({
      purchaseOrderId: received.id,
      lines: [
        {
          purchaseOrderLineId: received.lines[0].id,
          locationId,
          quantityReceived: '1',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-closed-grn`,
    });
    await expect(
      recordGoodsReceipt.execute({
        purchaseOrderId: received.id,
        lines: [
          {
            purchaseOrderLineId: received.lines[0].id,
            locationId,
            quantityReceived: '1',
          },
        ],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-closed-again`,
      }),
    ).rejects.toBeInstanceOf(InboundInvalidTransitionError);
  });

  it('rejects cancel after the first goods receipt', async () => {
    const created = await orderedPurchase(`${runId}-cancel`, '3');
    await recordGoodsReceipt.execute({
      purchaseOrderId: created.id,
      lines: [
        {
          purchaseOrderLineId: created.lines[0].id,
          locationId,
          quantityReceived: '1',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-cancel-grn`,
    });

    await expect(
      cancelPurchaseOrder.execute(created.id, { userId, role: Role.Staff }),
    ).rejects.toBeInstanceOf(InboundInvalidTransitionError);
  });

  it('returns the same goods receipt to two concurrent requests with one key', async () => {
    const created = await orderedPurchase(`${runId}-race`, '10');
    const request = () =>
      recordGoodsReceipt.execute({
        purchaseOrderId: created.id,
        lines: [
          {
            purchaseOrderLineId: created.lines[0].id,
            locationId,
            quantityReceived: '6',
          },
        ],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-race-grn`,
      });

    const [first, second] = await Promise.all([request(), request()]);

    expect(first.receipt.id).toBe(second.receipt.id);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    const line = await prisma.purchaseOrderLine.findUniqueOrThrow({
      where: { id: created.lines[0].id },
    });
    expect(line.receivedQty.toFixed(4)).toBe('6.0000');
    expect(
      await prisma.goodsReceipt.count({
        where: { purchaseOrderId: created.id },
      }),
    ).toBe(1);
  });

  async function orderedPurchase(key: string, orderedQty: string) {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: key,
    });
    createdOrderIds.push(created.order.id);
    await submitPurchaseOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
    return created.order;
  }
});
