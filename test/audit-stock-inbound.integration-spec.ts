import { Prisma } from '@prisma/client';
import { RecordGoodsReceiptUseCase } from '../src/application/inbound/record-goods-receipt.use-case';
import { CancelPurchaseOrderUseCase } from '../src/application/inbound/cancel-purchase-order.use-case';
import { CreatePurchaseOrderUseCase } from '../src/application/inbound/create-purchase-order.use-case';
import { SubmitPurchaseOrderUseCase } from '../src/application/inbound/submit-purchase-order.use-case';
import type { AuditActor } from '../src/application/audit/audit-entry';
import {
  InboundInvalidTransitionError,
  InboundOverReceiptError,
  PurchaseOrderNotFoundError,
} from '../src/domain/inbound/inbound.errors';
import { Role } from '../src/domain/auth/role';
import {
  InvalidStockInputError,
  ProductInactiveForStockError,
  StockInsufficientError,
} from '../src/domain/stock/stock.errors';
import { PrismaGoodsReceiptRepository } from '../src/infrastructure/inbound/prisma-goods-receipt.repository';
import { PrismaPurchaseOrderRepository } from '../src/infrastructure/inbound/prisma-purchase-order.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { requestContext } from '../src/infrastructure/observability/request-context';

describe('audit stock and inbound documents (integration)', () => {
  const prisma = new PrismaService();
  const ledger = new PrismaStockLedgerRepository(prisma);
  const purchaseOrders = new PrismaPurchaseOrderRepository(prisma);
  const receipts = new PrismaGoodsReceiptRepository(prisma);
  const recordAdjustment = new RecordAdjustmentUseCase(ledger);
  const createPurchaseOrder = new CreatePurchaseOrderUseCase(purchaseOrders);
  const submitPurchaseOrder = new SubmitPurchaseOrderUseCase(purchaseOrders);
  const cancelPurchaseOrder = new CancelPurchaseOrderUseCase(purchaseOrders);
  const recordGoodsReceipt = new RecordGoodsReceiptUseCase(receipts);

  const runId = `audit-in-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Staff };

  let productA = '';
  let productB = '';
  let inactiveProductId = '';
  let supplierId = '';
  let stockedLocationId = '';
  let emptyLocationId = '';
  let shortLocationId = '';
  let adjustmentKey = '';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@audit-inbound.test`,
        passwordHash: 'unused-for-audit-inbound-test',
        fullName: 'Audit Inbound Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    actor.userId = user.id;

    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Audit Inbound' },
    });
    const supplier = await prisma.supplier.create({
      data: { code: `SUP-${runId}`.slice(0, 32), name: 'Audit Supplier' },
    });
    supplierId = supplier.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Audit WH' },
    });
    const [first, second, inactive, stocked, empty, short] = await Promise.all([
      prisma.product.create({
        data: {
          sku: `A-${runId}`.slice(0, 32),
          name: 'Audit Widget A',
          categoryId: category.id,
          unit: 'EA',
          reorderPoint: new Prisma.Decimal('1'),
        },
      }),
      prisma.product.create({
        data: {
          sku: `B-${runId}`.slice(0, 32),
          name: 'Audit Widget B',
          categoryId: category.id,
          unit: 'EA',
          reorderPoint: new Prisma.Decimal('1'),
        },
      }),
      prisma.product.create({
        data: {
          sku: `X-${runId}`.slice(0, 32),
          name: 'Inactive Widget',
          categoryId: category.id,
          unit: 'EA',
          reorderPoint: new Prisma.Decimal('1'),
          isActive: false,
        },
      }),
      prisma.location.create({
        data: { warehouseId: warehouse.id, code: 'STK', name: 'Stocked' },
      }),
      prisma.location.create({
        data: { warehouseId: warehouse.id, code: 'NEW', name: 'Empty' },
      }),
      prisma.location.create({
        data: { warehouseId: warehouse.id, code: 'SHT', name: 'Short' },
      }),
    ]);
    productA = first.id;
    productB = second.id;
    inactiveProductId = inactive.id;
    stockedLocationId = stocked.id;
    emptyLocationId = empty.id;
    shortLocationId = short.id;
    await prisma.stockBalance.createMany({
      data: [
        {
          productId: productA,
          locationId: stockedLocationId,
          onHand: new Prisma.Decimal('10'),
          reserved: new Prisma.Decimal('2'),
        },
        {
          productId: productA,
          locationId: shortLocationId,
          onHand: new Prisma.Decimal('1'),
          reserved: new Prisma.Decimal('1'),
        },
      ],
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('writes one STOCK_ADJUSTED row with balances, then a replay adds none', async () => {
    await setBalance(productA, stockedLocationId, '10', '2');
    adjustmentKey = `${runId}-shrink`;
    const posted = await requestContext.run({ requestId: `${runId}-adj` }, () =>
      recordAdjustment.execute({
        productId: productA,
        locationId: stockedLocationId,
        quantityDelta: '-3',
        reasonCode: 'DAMAGED',
        note: 'shrinkage',
        actor,
        idempotencyKey: adjustmentKey,
      }),
    );

    const rows = await audits(posted.movement.id, 'STOCK_ADJUSTED');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        actorUserId: actor.userId,
        actorRole: Role.Staff,
        entityType: 'STOCK_MOVEMENT',
        entityId: posted.movement.id,
        requestId: `${runId}-adj`,
        before: null,
        after: {
          productId: productA,
          locationId: stockedLocationId,
          type: 'ADJUSTMENT',
          quantityDelta: '-3.0000',
          reasonCode: 'DAMAGED',
          note: 'shrinkage',
        },
        metadata: {
          balances: [
            {
              productId: productA,
              locationId: stockedLocationId,
              before: { onHand: '10.0000', reserved: '2.0000' },
              after: { onHand: '7.0000', reserved: '2.0000' },
            },
          ],
          movementIds: [posted.movement.id],
        },
      }),
    );

    const replay = await recordAdjustment.execute({
      productId: productA,
      locationId: stockedLocationId,
      quantityDelta: '-3',
      reasonCode: 'DAMAGED',
      note: 'shrinkage',
      actor,
      idempotencyKey: adjustmentKey,
    });
    expect(replay.replayed).toBe(true);
    expect(await audits(posted.movement.id, 'STOCK_ADJUSTED')).toHaveLength(1);
  });

  it('writes no audit row when an adjustment is rejected', async () => {
    const before = await prisma.auditLog.count({
      where: { actorUserId: actor.userId, action: 'STOCK_ADJUSTED' },
    });

    await expect(
      recordAdjustment.execute({
        productId: productA,
        locationId: shortLocationId,
        quantityDelta: '-1',
        reasonCode: 'LOST',
        actor,
        idempotencyKey: `${runId}-short`,
      }),
    ).rejects.toBeInstanceOf(StockInsufficientError);
    await expect(
      recordAdjustment.execute({
        productId: inactiveProductId,
        locationId: stockedLocationId,
        quantityDelta: '1',
        reasonCode: 'FOUND',
        actor,
        idempotencyKey: `${runId}-inactive`,
      }),
    ).rejects.toBeInstanceOf(ProductInactiveForStockError);
    await expect(
      recordAdjustment.execute({
        productId: productA,
        locationId: stockedLocationId,
        quantityDelta: '1',
        reasonCode: 'NOPE',
        actor,
        idempotencyKey: `${runId}-bad-reason`,
      }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);

    expect(
      await prisma.auditLog.count({
        where: { actorUserId: actor.userId, action: 'STOCK_ADJUSTED' },
      }),
    ).toBe(before);
  });

  it('writes one row for purchase order create, submit, and cancel', async () => {
    const created = await requestContext.run({ requestId: `${runId}-po` }, () =>
      createPurchaseOrder.execute({
        supplierId,
        lines: [{ productId: productA, orderedQty: '5' }],
        actor,
        idempotencyKey: `${runId}-po-create`,
      }),
    );
    const createdRows = await audits(
      created.order.id,
      'PURCHASE_ORDER_CREATED',
    );
    expect(createdRows).toHaveLength(1);
    expect(createdRows[0]).toEqual(
      expect.objectContaining({
        entityType: 'PURCHASE_ORDER',
        requestId: `${runId}-po`,
        before: null,
        after: {
          number: created.order.number,
          supplierId,
          status: 'DRAFT',
          expectedAt: null,
          lineCount: 1,
        },
        metadata: null,
      }),
    );

    const replay = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: productA, orderedQty: '5' }],
      actor,
      idempotencyKey: `${runId}-po-create`,
    });
    expect(replay.replayed).toBe(true);
    expect(
      await audits(created.order.id, 'PURCHASE_ORDER_CREATED'),
    ).toHaveLength(1);

    await submitPurchaseOrder.execute(created.order.id, actor);
    expect(await audits(created.order.id, 'PURCHASE_ORDER_SUBMITTED')).toEqual([
      expect.objectContaining({
        before: { status: 'DRAFT' },
        after: { status: 'ORDERED' },
        metadata: null,
      }),
    ]);

    const ordered = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: productB, orderedQty: '2' }],
      actor,
      idempotencyKey: `${runId}-po-ordered`,
    });
    await submitPurchaseOrder.execute(ordered.order.id, actor);
    await cancelPurchaseOrder.execute(ordered.order.id, actor);
    expect(await audits(ordered.order.id, 'PURCHASE_ORDER_CANCELLED')).toEqual([
      expect.objectContaining({
        before: { status: 'ORDERED' },
        after: { status: 'CANCELLED' },
        metadata: null,
      }),
    ]);

    const draft = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: productB, orderedQty: '1' }],
      actor,
      idempotencyKey: `${runId}-po-draft`,
    });
    await cancelPurchaseOrder.execute(draft.order.id, actor);
    expect(await audits(draft.order.id, 'PURCHASE_ORDER_CANCELLED')).toEqual([
      expect.objectContaining({
        before: { status: 'DRAFT' },
        after: { status: 'CANCELLED' },
      }),
    ]);
  });

  it('writes no purchase-order audit row for a replay, a missing order, or an illegal submit', async () => {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: productA, orderedQty: '1' }],
      actor,
      idempotencyKey: `${runId}-po-reject`,
    });
    await cancelPurchaseOrder.execute(created.order.id, actor);
    const before = await prisma.auditLog.count({
      where: { entityId: created.order.id },
    });

    await expect(
      submitPurchaseOrder.execute(created.order.id, actor),
    ).rejects.toBeInstanceOf(InboundInvalidTransitionError);
    await expect(
      submitPurchaseOrder.execute(`${runId}-missing`, actor),
    ).rejects.toBeInstanceOf(PurchaseOrderNotFoundError);

    expect(
      await prisma.auditLog.count({ where: { entityId: created.order.id } }),
    ).toBe(before);
    expect(
      await prisma.auditLog.count({
        where: { entityId: `${runId}-missing` },
      }),
    ).toBe(0);
  });

  it('writes one goods receipt row for two lines, including a new bin at zero', async () => {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [
        { productId: productA, orderedQty: '5' },
        { productId: productB, orderedQty: '4' },
      ],
      actor,
      idempotencyKey: `${runId}-grn-po`,
    });
    await submitPurchaseOrder.execute(created.order.id, actor);
    await setBalance(productA, stockedLocationId, '7', '2');
    await prisma.stockBalance.deleteMany({
      where: { productId: productB, locationId: emptyLocationId },
    });
    const [lineA, lineB] = [...created.order.lines].sort(
      (left, right) => left.lineNumber - right.lineNumber,
    );

    const posted = await requestContext.run({ requestId: `${runId}-grn` }, () =>
      recordGoodsReceipt.execute({
        purchaseOrderId: created.order.id,
        lines: [
          {
            purchaseOrderLineId: lineA.id,
            locationId: stockedLocationId,
            quantityReceived: '2',
          },
          {
            purchaseOrderLineId: lineB.id,
            locationId: emptyLocationId,
            quantityReceived: '1.5',
          },
        ],
        actor,
        idempotencyKey: `${runId}-grn`,
      }),
    );

    expect(posted.replayed).toBe(false);
    expect(posted.receipt.purchaseOrderStatus).toBe('PARTIALLY_RECEIVED');
    const rows = await audits(posted.receipt.id, 'GOODS_RECEIPT_RECORDED');
    expect(rows).toHaveLength(1);
    const metadata = rows[0].metadata as {
      purchaseOrderStatus: { before: string; after: string };
      balances: Array<{
        productId: string;
        locationId: string;
        before: { onHand: string; reserved: string };
        after: { onHand: string; reserved: string };
      }>;
      movementIds: string[];
    };
    expect(rows[0].before).toBeNull();
    expect(rows[0].requestId).toBe(`${runId}-grn`);
    expect(rows[0].after).toEqual({
      purchaseOrderId: created.order.id,
      lines: [
        {
          productId: productA,
          locationId: stockedLocationId,
          quantity: '2.0000',
        },
        {
          productId: productB,
          locationId: emptyLocationId,
          quantity: '1.5000',
        },
      ],
    });
    expect(metadata.purchaseOrderStatus).toEqual({
      before: 'ORDERED',
      after: 'PARTIALLY_RECEIVED',
    });
    expect(metadata.movementIds).toHaveLength(2);
    expect(metadata.balances).toEqual(
      [
        {
          productId: productA,
          locationId: stockedLocationId,
          before: { onHand: '7.0000', reserved: '2.0000' },
          after: { onHand: '9.0000', reserved: '2.0000' },
        },
        {
          productId: productB,
          locationId: emptyLocationId,
          before: { onHand: '0.0000', reserved: '0.0000' },
          after: { onHand: '1.5000', reserved: '0.0000' },
        },
      ].sort(byBin),
    );

    const replay = await recordGoodsReceipt.execute({
      purchaseOrderId: created.order.id,
      lines: [
        {
          purchaseOrderLineId: lineA.id,
          locationId: stockedLocationId,
          quantityReceived: '2',
        },
        {
          purchaseOrderLineId: lineB.id,
          locationId: emptyLocationId,
          quantityReceived: '1.5',
        },
      ],
      actor,
      idempotencyKey: `${runId}-grn`,
    });
    expect(replay.replayed).toBe(true);
    expect(
      await audits(posted.receipt.id, 'GOODS_RECEIPT_RECORDED'),
    ).toHaveLength(1);
  });

  it('writes no goods-receipt audit row for over-receipt, a draft order, or a lost race', async () => {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: productA, orderedQty: '1' }],
      actor,
      idempotencyKey: `${runId}-grn-over-po`,
    });
    await submitPurchaseOrder.execute(created.order.id, actor);
    const before = await prisma.auditLog.count({
      where: { action: 'GOODS_RECEIPT_RECORDED', actorUserId: actor.userId },
    });

    await expect(
      recordGoodsReceipt.execute({
        purchaseOrderId: created.order.id,
        lines: [
          {
            purchaseOrderLineId: created.order.lines[0].id,
            locationId: stockedLocationId,
            quantityReceived: '2',
          },
        ],
        actor,
        idempotencyKey: `${runId}-grn-over`,
      }),
    ).rejects.toBeInstanceOf(InboundOverReceiptError);

    const draft = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: productB, orderedQty: '1' }],
      actor,
      idempotencyKey: `${runId}-grn-draft-po`,
    });
    await expect(
      recordGoodsReceipt.execute({
        purchaseOrderId: draft.order.id,
        lines: [
          {
            purchaseOrderLineId: draft.order.lines[0].id,
            locationId: emptyLocationId,
            quantityReceived: '1',
          },
        ],
        actor,
        idempotencyKey: `${runId}-grn-draft`,
      }),
    ).rejects.toBeInstanceOf(InboundInvalidTransitionError);

    expect(
      await prisma.auditLog.count({
        where: { action: 'GOODS_RECEIPT_RECORDED', actorUserId: actor.userId },
      }),
    ).toBe(before);

    const raceOrder = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: productB, orderedQty: '3' }],
      actor,
      idempotencyKey: `${runId}-grn-race-po`,
    });
    await submitPurchaseOrder.execute(raceOrder.order.id, actor);
    const receive = () =>
      recordGoodsReceipt.execute({
        purchaseOrderId: raceOrder.order.id,
        lines: [
          {
            purchaseOrderLineId: raceOrder.order.lines[0].id,
            locationId: emptyLocationId,
            quantityReceived: '1',
          },
        ],
        actor,
        idempotencyKey: `${runId}-grn-race`,
      });
    const settled = await Promise.allSettled([receive(), receive()]);
    const posted = settled.find((result) => result.status === 'fulfilled');
    expect(posted?.status).toBe('fulfilled');
    if (posted?.status !== 'fulfilled') {
      return;
    }
    expect(
      await audits(posted.value.receipt.id, 'GOODS_RECEIPT_RECORDED'),
    ).toHaveLength(1);
    expect(
      await prisma.goodsReceipt.count({
        where: { purchaseOrderId: raceOrder.order.id },
      }),
    ).toBe(1);
  });

  async function audits(entityId: string, action: string) {
    return prisma.auditLog.findMany({
      where: { entityId, action },
      orderBy: { occurredAt: 'asc' },
    });
  }

  async function setBalance(
    productId: string,
    locationId: string,
    onHand: string,
    reserved: string,
  ) {
    await prisma.stockBalance.update({
      where: { productId_locationId: { productId, locationId } },
      data: {
        onHand: new Prisma.Decimal(onHand),
        reserved: new Prisma.Decimal(reserved),
      },
    });
  }
});

function byBin(
  left: { productId: string; locationId: string },
  right: { productId: string; locationId: string },
): number {
  if (left.productId === right.productId) {
    return left.locationId < right.locationId ? -1 : 1;
  }
  return left.productId < right.productId ? -1 : 1;
}
