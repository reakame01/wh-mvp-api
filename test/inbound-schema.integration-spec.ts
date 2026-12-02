import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

/**
 * Slice 4.1 schema invariants against real PostgreSQL.
 * No HTTP API yet: the checks live in the database.
 */
describe('inbound schema constraints (integration)', () => {
  const prisma = new PrismaService();
  const runId = `inb-${Date.now()}`;

  let userId = '';
  let supplierId = '';
  let productId = '';
  let otherProductId = '';
  let locationId = '';
  let purchaseOrderId = '';
  let purchaseOrderLineId = '';
  let otherPurchaseOrderLineId = '';
  let goodsReceiptId = '';
  let goodsReceiptLineId = '';

  beforeAll(async () => {
    await prisma.$connect();

    const user = await prisma.user.create({
      data: {
        email: `${runId}@inbound.test`,
        passwordHash: 'unused-for-inbound-schema-test',
        fullName: 'Inbound Schema Tester',
        role: 'Admin',
        isActive: true,
      },
    });
    userId = user.id;

    const supplier = await prisma.supplier.create({
      data: { code: `SUP-${runId}`.slice(0, 32), name: 'Inbound Supplier' },
    });
    supplierId = supplier.id;

    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Inbound Category' },
    });
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'Inbound Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
    const otherProduct = await prisma.product.create({
      data: {
        sku: `SKU2-${runId}`.slice(0, 32),
        name: 'Other Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    otherProductId = otherProduct.id;

    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Inbound WH' },
    });
    const location = await prisma.location.create({
      data: {
        warehouseId: warehouse.id,
        code: 'BIN-I1',
        name: 'Inbound Bin',
      },
    });
    locationId = location.id;

    const purchaseOrder = await prisma.purchaseOrder.create({
      data: {
        number: `PO-${runId}`,
        supplierId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-po`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal('10'),
            receivedQty: new Prisma.Decimal('0'),
          },
        },
      },
      include: { lines: true },
    });
    purchaseOrderId = purchaseOrder.id;
    purchaseOrderLineId = purchaseOrder.lines[0].id;

    const otherOrder = await prisma.purchaseOrder.create({
      data: {
        number: `PO2-${runId}`,
        supplierId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-po-2`,
        lines: {
          create: {
            lineNumber: 1,
            productId: otherProductId,
            orderedQty: new Prisma.Decimal('5'),
            receivedQty: new Prisma.Decimal('0'),
          },
        },
      },
      include: { lines: true },
    });
    otherPurchaseOrderLineId = otherOrder.lines[0].id;

    const receipt = await prisma.goodsReceipt.create({
      data: {
        number: `GRN-${runId}`,
        purchaseOrderId,
        createdByUserId: userId,
        idempotencyKey: `${runId}-grn`,
        lines: {
          create: {
            lineNumber: 1,
            purchaseOrderLineId,
            locationId,
            quantityReceived: new Prisma.Decimal('4'),
          },
        },
      },
      include: { lines: true },
    });
    goodsReceiptId = receipt.id;
    goodsReceiptLineId = receipt.lines[0].id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('stores a draft purchase order whose line starts at received quantity zero', async () => {
    const line = await prisma.purchaseOrderLine.findUniqueOrThrow({
      where: { id: purchaseOrderLineId },
    });
    const header = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: purchaseOrderId },
    });

    expect(header.status).toBe('DRAFT');
    expect(line.receivedQty.toFixed(4)).toBe('0.0000');
    expect(line.orderedQty.toFixed(4)).toBe('10.0000');
  });

  it('rejects a non-positive ordered quantity and a received quantity outside the ordered range', async () => {
    await expect(
      prisma.purchaseOrderLine.create({
        data: {
          purchaseOrderId,
          lineNumber: 2,
          productId: otherProductId,
          orderedQty: new Prisma.Decimal('0'),
          receivedQty: new Prisma.Decimal('0'),
        },
      }),
    ).rejects.toThrow(/purchase_order_lines_ordered_qty_check/);

    await expect(
      prisma.purchaseOrderLine.update({
        where: { id: purchaseOrderLineId },
        data: { receivedQty: new Prisma.Decimal('11') },
      }),
    ).rejects.toThrow(/purchase_order_lines_received_qty_check/);
  });

  it('rejects a zero receipt quantity and a second receipt of the same purchase order line', async () => {
    await expect(
      prisma.goodsReceiptLine.create({
        data: {
          goodsReceiptId,
          purchaseOrderId,
          lineNumber: 2,
          purchaseOrderLineId,
          locationId,
          quantityReceived: new Prisma.Decimal('1'),
        },
      }),
    ).rejects.toThrow(/goods_receipt_id`,`purchase_order_line_id/);

    const emptyReceipt = await prisma.goodsReceipt.create({
      data: {
        number: `GRN0-${runId}`,
        purchaseOrderId,
        createdByUserId: userId,
        idempotencyKey: `${runId}-grn-zero`,
      },
    });
    await expect(
      prisma.goodsReceiptLine.create({
        data: {
          goodsReceiptId: emptyReceipt.id,
          purchaseOrderId,
          lineNumber: 1,
          purchaseOrderLineId,
          locationId,
          quantityReceived: new Prisma.Decimal('0'),
        },
      }),
    ).rejects.toThrow(/goods_receipt_lines_qty_check/);
  });

  it('rejects a receipt line whose purchase order line belongs to another order', async () => {
    await expect(
      prisma.goodsReceiptLine.create({
        data: {
          goodsReceiptId,
          purchaseOrderId,
          lineNumber: 4,
          purchaseOrderLineId: otherPurchaseOrderLineId,
          locationId,
          quantityReceived: new Prisma.Decimal('1'),
        },
      }),
    ).rejects.toThrow(/goods_receipt_lines_po_line_fkey/);
  });

  it('keeps existing adjustment reasons and rejects a receipt row with the wrong shape', async () => {
    const adjustmentsMissingReason = await prisma.stockMovement.count({
      where: { type: 'ADJUSTMENT', reasonCode: null },
    });
    expect(adjustmentsMissingReason).toBe(0);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'RECEIPT',
          quantityDelta: new Prisma.Decimal('4'),
          reasonCode: 'FOUND',
          createdByUserId: userId,
          idempotencyKey: `${runId}-receipt-with-reason`,
          goodsReceiptLineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'RECEIPT',
          quantityDelta: new Prisma.Decimal('-1'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-receipt-negative`,
          goodsReceiptLineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'RECEIPT',
          quantityDelta: new Prisma.Decimal('4'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-receipt-unlinked`,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);
  });

  it('rejects an adjustment that omits its reason or points at a receipt line', async () => {
    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'ADJUSTMENT',
          quantityDelta: new Prisma.Decimal('1'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-adjustment-no-reason`,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'ADJUSTMENT',
          quantityDelta: new Prisma.Decimal('-1'),
          reasonCode: 'DAMAGED',
          createdByUserId: userId,
          idempotencyKey: `${runId}-adjustment-with-line`,
          goodsReceiptLineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);
  });

  it('stores one positive receipt movement and still blocks updates', async () => {
    const movement = await prisma.stockMovement.create({
      data: {
        productId,
        locationId,
        type: 'RECEIPT',
        quantityDelta: new Prisma.Decimal('4'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: `grn:${goodsReceiptId}:1`,
        goodsReceiptLineId,
      },
    });

    expect(movement.type).toBe('RECEIPT');
    expect(movement.reasonCode).toBeNull();
    expect(movement.goodsReceiptLineId).toBe(goodsReceiptLineId);

    await expect(
      prisma.stockMovement.update({
        where: { id: movement.id },
        data: { note: 'tampered' },
      }),
    ).rejects.toThrow(/STOCK_MOVEMENT_IMMUTABLE/);
  });

  it('rejects a repeated product, a repeated idempotency key, and deleting an order that still has lines', async () => {
    await expect(
      prisma.purchaseOrderLine.create({
        data: {
          purchaseOrderId,
          lineNumber: 2,
          productId,
          orderedQty: new Prisma.Decimal('1'),
          receivedQty: new Prisma.Decimal('0'),
        },
      }),
    ).rejects.toThrow(/purchase_order_id`,`product_id/);

    await expect(
      prisma.purchaseOrder.create({
        data: {
          number: `PO3-${runId}`,
          supplierId,
          status: 'DRAFT',
          createdByUserId: userId,
          idempotencyKey: `${runId}-po`,
        },
      }),
    ).rejects.toThrow(/created_by_user_id`,`idempotency_key/);

    await expect(
      prisma.purchaseOrder.delete({ where: { id: purchaseOrderId } }),
    ).rejects.toThrow(/purchase_order_lines_purchase_order_id_fkey/);
  });
});
