import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

/**
 * Slice 5.1 schema invariants against real PostgreSQL.
 * No HTTP API yet: the checks live in the database.
 */
describe('outbound schema constraints (integration)', () => {
  const prisma = new PrismaService();
  const runId = `out-${Date.now()}`;

  let userId = '';
  let customerId = '';
  let warehouseId = '';
  let productId = '';
  let otherProductId = '';
  let locationId = '';
  let emptyLocationId = '';
  let spareLocationId = '';
  let salesOrderId = '';
  let salesOrderLineId = '';
  let otherSalesOrderId = '';
  let allocationId = '';
  let goodsReceiptLineId = '';

  beforeAll(async () => {
    await prisma.$connect();

    const user = await prisma.user.create({
      data: {
        email: `${runId}@outbound.test`,
        passwordHash: 'unused-for-outbound-schema-test',
        fullName: 'Outbound Schema Tester',
        role: 'Admin',
        isActive: true,
      },
    });
    userId = user.id;

    const customer = await prisma.customer.create({
      data: { code: `CUS-${runId}`.slice(0, 32), name: 'Outbound Customer' },
    });
    customerId = customer.id;

    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Outbound Category' },
    });
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'Outbound Widget',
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
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Outbound WH' },
    });
    warehouseId = warehouse.id;
    const location = await prisma.location.create({
      data: { warehouseId, code: 'BIN-O1', name: 'Outbound Bin' },
    });
    locationId = location.id;
    const emptyLocation = await prisma.location.create({
      data: { warehouseId, code: 'BIN-O2', name: 'Empty Bin' },
    });
    emptyLocationId = emptyLocation.id;
    const spareLocation = await prisma.location.create({
      data: { warehouseId, code: 'BIN-O3', name: 'Spare Bin' },
    });
    spareLocationId = spareLocation.id;

    await prisma.stockBalance.createMany({
      data: [
        {
          productId,
          locationId,
          onHand: new Prisma.Decimal('10'),
          reserved: new Prisma.Decimal('0'),
        },
        {
          productId: otherProductId,
          locationId,
          onHand: new Prisma.Decimal('10'),
          reserved: new Prisma.Decimal('0'),
        },
        {
          productId: otherProductId,
          locationId: emptyLocationId,
          onHand: new Prisma.Decimal('10'),
          reserved: new Prisma.Decimal('0'),
        },
        {
          productId,
          locationId: spareLocationId,
          onHand: new Prisma.Decimal('10'),
          reserved: new Prisma.Decimal('0'),
        },
        {
          productId: otherProductId,
          locationId: spareLocationId,
          onHand: new Prisma.Decimal('10'),
          reserved: new Prisma.Decimal('0'),
        },
      ],
    });

    const supplier = await prisma.supplier.create({
      data: { code: `SUP-${runId}`.slice(0, 32), name: 'Outbound Supplier' },
    });
    const purchaseOrder = await prisma.purchaseOrder.create({
      data: {
        number: `PO-${runId}`,
        supplierId: supplier.id,
        status: 'ORDERED',
        createdByUserId: userId,
        idempotencyKey: `${runId}-po`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal('4'),
            receivedQty: new Prisma.Decimal('0'),
          },
        },
      },
      include: { lines: true },
    });
    const receipt = await prisma.goodsReceipt.create({
      data: {
        number: `GRN-${runId}`,
        purchaseOrderId: purchaseOrder.id,
        createdByUserId: userId,
        idempotencyKey: `${runId}-grn`,
        lines: {
          create: {
            lineNumber: 1,
            purchaseOrderLineId: purchaseOrder.lines[0].id,
            locationId,
            quantityReceived: new Prisma.Decimal('4'),
          },
        },
      },
      include: { lines: true },
    });
    goodsReceiptLineId = receipt.lines[0].id;

    const salesOrder = await prisma.salesOrder.create({
      data: {
        number: `SO-${runId}`,
        customerId,
        warehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-so`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal('3'),
          },
        },
      },
      include: { lines: true },
    });
    salesOrderId = salesOrder.id;
    salesOrderLineId = salesOrder.lines[0].id;

    const otherOrder = await prisma.salesOrder.create({
      data: {
        number: `SO2-${runId}`,
        customerId,
        warehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-so-2`,
        lines: {
          create: {
            lineNumber: 1,
            productId: otherProductId,
            orderedQty: new Prisma.Decimal('1'),
          },
        },
      },
    });
    otherSalesOrderId = otherOrder.id;

    const allocation = await prisma.stockAllocation.create({
      data: {
        salesOrderId,
        salesOrderLineId,
        productId,
        locationId,
        quantity: new Prisma.Decimal('2'),
        status: 'ACTIVE',
        createdByUserId: userId,
      },
    });
    allocationId = allocation.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('stores an active customer and rejects a duplicate code', async () => {
    const stored = await prisma.customer.findUniqueOrThrow({
      where: { id: customerId },
    });
    expect(stored.isActive).toBe(true);

    await expect(
      prisma.customer.create({
        data: { code: stored.code, name: 'Duplicate' },
      }),
    ).rejects.toThrow(/`code`/);
  });

  it('stores a draft sales order and accepts only the outbound statuses', async () => {
    const line = await prisma.salesOrderLine.findUniqueOrThrow({
      where: { id: salesOrderLineId },
    });
    const header = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: salesOrderId },
    });
    expect(header.status).toBe('DRAFT');
    expect(line.orderedQty.toFixed(4)).toBe('3.0000');

    for (const status of [
      'CONFIRMED',
      'ALLOCATED',
      'PICKED',
      'SHIPPED',
      'CANCELLED',
    ] as const) {
      const updated = await prisma.salesOrder.update({
        where: { id: otherSalesOrderId },
        data: { status },
      });
      expect(updated.status).toBe(status);
    }

    await expect(
      prisma.$executeRaw`
        UPDATE "sales_orders"
        SET "status" = 'NOPE'
        WHERE "id" = ${salesOrderId}
      `,
    ).rejects.toThrow(/SalesOrderStatus/);
  });

  it('rejects a non-positive line, a repeated product, a repeated line number, and a repeated order key', async () => {
    await expect(
      prisma.salesOrderLine.create({
        data: {
          salesOrderId,
          lineNumber: 2,
          productId: otherProductId,
          orderedQty: new Prisma.Decimal('0'),
        },
      }),
    ).rejects.toThrow(/sales_order_lines_ordered_qty_check/);

    await expect(
      prisma.salesOrderLine.create({
        data: {
          salesOrderId,
          lineNumber: 2,
          productId,
          orderedQty: new Prisma.Decimal('1'),
        },
      }),
    ).rejects.toThrow(/sales_order_id`,`product_id/);

    await expect(
      prisma.salesOrderLine.create({
        data: {
          salesOrderId,
          lineNumber: 1,
          productId: otherProductId,
          orderedQty: new Prisma.Decimal('1'),
        },
      }),
    ).rejects.toThrow(/sales_order_id`,`line_number/);

    await expect(
      prisma.salesOrder.create({
        data: {
          number: `SO-${runId}`,
          customerId,
          warehouseId,
          status: 'DRAFT',
          createdByUserId: userId,
          idempotencyKey: `${runId}-so-other-key`,
        },
      }),
    ).rejects.toThrow(/`number`/);

    await expect(
      prisma.salesOrder.create({
        data: {
          number: `SO3-${runId}`,
          customerId,
          warehouseId,
          status: 'DRAFT',
          createdByUserId: userId,
          idempotencyKey: `${runId}-so`,
        },
      }),
    ).rejects.toThrow(/`created_by_user_id`,`idempotency_key`/);
  });

  it('stores an active allocation and rejects a quantity or closed-at that breaks the lifecycle', async () => {
    const stored = await prisma.stockAllocation.findUniqueOrThrow({
      where: { id: allocationId },
    });
    expect(stored.status).toBe('ACTIVE');
    expect(stored.closedAt).toBeNull();
    expect(stored.quantity.toFixed(4)).toBe('2.0000');

    const closed = await prisma.stockAllocation.create({
      data: {
        salesOrderId: otherSalesOrderId,
        salesOrderLineId: (
          await prisma.salesOrderLine.findFirstOrThrow({
            where: { salesOrderId: otherSalesOrderId },
          })
        ).id,
        productId: otherProductId,
        locationId,
        quantity: new Prisma.Decimal('1'),
        status: 'RELEASED',
        closedAt: new Date('2026-12-03T09:00:00.000Z'),
        createdByUserId: userId,
      },
    });
    expect(closed.status).toBe('RELEASED');

    await expect(
      prisma.stockAllocation.create({
        data: {
          salesOrderId: otherSalesOrderId,
          salesOrderLineId: closed.salesOrderLineId,
          productId: otherProductId,
          locationId: spareLocationId,
          quantity: new Prisma.Decimal('0'),
          status: 'ACTIVE',
          createdByUserId: userId,
        },
      }),
    ).rejects.toThrow(/stock_allocations_quantity_check/);

    await expect(
      prisma.stockAllocation.create({
        data: {
          salesOrderId: otherSalesOrderId,
          salesOrderLineId: closed.salesOrderLineId,
          productId: otherProductId,
          locationId: spareLocationId,
          quantity: new Prisma.Decimal('1'),
          status: 'ACTIVE',
          closedAt: new Date('2026-12-03T09:00:00.000Z'),
          createdByUserId: userId,
        },
      }),
    ).rejects.toThrow(/stock_allocations_closed_at_check/);

    await expect(
      prisma.stockAllocation.create({
        data: {
          salesOrderId: otherSalesOrderId,
          salesOrderLineId: closed.salesOrderLineId,
          productId: otherProductId,
          locationId: spareLocationId,
          quantity: new Prisma.Decimal('1'),
          status: 'RELEASED',
          createdByUserId: userId,
        },
      }),
    ).rejects.toThrow(/stock_allocations_closed_at_check/);
  });

  it('rejects a second allocation of the same line at the same location', async () => {
    await expect(
      prisma.stockAllocation.create({
        data: {
          salesOrderId,
          salesOrderLineId,
          productId,
          locationId,
          quantity: new Prisma.Decimal('1'),
          status: 'ACTIVE',
          createdByUserId: userId,
        },
      }),
    ).rejects.toThrow(/`sales_order_line_id`,`location_id`/);
  });

  it('rejects an allocation whose product or order does not match the sales order line', async () => {
    await expect(
      prisma.stockAllocation.create({
        data: {
          salesOrderId,
          salesOrderLineId,
          productId: otherProductId,
          locationId: emptyLocationId,
          quantity: new Prisma.Decimal('1'),
          status: 'ACTIVE',
          createdByUserId: userId,
        },
      }),
    ).rejects.toThrow(/stock_allocations_so_line_fkey/);

    await expect(
      prisma.stockAllocation.create({
        data: {
          salesOrderId: otherSalesOrderId,
          salesOrderLineId,
          productId,
          locationId: spareLocationId,
          quantity: new Prisma.Decimal('1'),
          status: 'ACTIVE',
          createdByUserId: userId,
        },
      }),
    ).rejects.toThrow(/stock_allocations_so_line_fkey/);
  });

  it('rejects an allocation where that product has no balance row', async () => {
    const freshOrder = await prisma.salesOrder.create({
      data: {
        number: `SO4-${runId}`,
        customerId,
        warehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-so-4`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });

    await expect(
      prisma.stockAllocation.create({
        data: {
          salesOrderId: freshOrder.id,
          salesOrderLineId: freshOrder.lines[0].id,
          productId,
          locationId: emptyLocationId,
          quantity: new Prisma.Decimal('1'),
          status: 'ACTIVE',
          createdByUserId: userId,
        },
      }),
    ).rejects.toThrow(/stock_allocations_balance_fkey/);
  });

  it('stores one negative ISSUE movement and still blocks updates and deletes', async () => {
    const adjustment = await prisma.stockMovement.create({
      data: {
        productId,
        locationId,
        type: 'ADJUSTMENT',
        quantityDelta: new Prisma.Decimal('1'),
        reasonCode: 'FOUND',
        createdByUserId: userId,
        idempotencyKey: `${runId}-adjustment-ok`,
      },
    });
    expect(adjustment.type).toBe('ADJUSTMENT');
    expect(adjustment.reasonCode).toBe('FOUND');
    expect(adjustment.goodsReceiptLineId).toBeNull();
    expect(adjustment.stockAllocationId).toBeNull();

    const supplier = await prisma.supplier.create({
      data: {
        code: `SUP2-${runId}`.slice(0, 32),
        name: 'Receipt Proof Supplier',
      },
    });
    const purchaseOrder = await prisma.purchaseOrder.create({
      data: {
        number: `PO-OK-${runId}`,
        supplierId: supplier.id,
        status: 'ORDERED',
        createdByUserId: userId,
        idempotencyKey: `${runId}-po-ok`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal('1'),
            receivedQty: new Prisma.Decimal('0'),
          },
        },
      },
      include: { lines: true },
    });
    const receipt = await prisma.goodsReceipt.create({
      data: {
        number: `GRN-OK-${runId}`,
        purchaseOrderId: purchaseOrder.id,
        createdByUserId: userId,
        idempotencyKey: `${runId}-grn-ok`,
        lines: {
          create: {
            lineNumber: 1,
            purchaseOrderLineId: purchaseOrder.lines[0].id,
            locationId,
            quantityReceived: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });
    const receiptMovement = await prisma.stockMovement.create({
      data: {
        productId,
        locationId,
        type: 'RECEIPT',
        quantityDelta: new Prisma.Decimal('1'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: `${runId}-receipt-ok`,
        goodsReceiptLineId: receipt.lines[0].id,
      },
    });
    expect(receiptMovement.type).toBe('RECEIPT');
    expect(receiptMovement.quantityDelta.toFixed(4)).toBe('1.0000');
    expect(receiptMovement.reasonCode).toBeNull();
    expect(receiptMovement.goodsReceiptLineId).toBe(receipt.lines[0].id);
    expect(receiptMovement.stockAllocationId).toBeNull();

    const movement = await prisma.stockMovement.create({
      data: {
        productId,
        locationId,
        type: 'ISSUE',
        quantityDelta: new Prisma.Decimal('-2'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: `ship:${allocationId}`,
        stockAllocationId: allocationId,
      },
    });
    expect(movement.type).toBe('ISSUE');
    expect(movement.quantityDelta.toFixed(4)).toBe('-2.0000');
    expect(movement.stockAllocationId).toBe(allocationId);
    expect(movement.reasonCode).toBeNull();
    expect(movement.goodsReceiptLineId).toBeNull();

    await expect(
      prisma.stockMovement.update({
        where: { id: movement.id },
        data: { note: 'tampered' },
      }),
    ).rejects.toThrow(/STOCK_MOVEMENT_IMMUTABLE/);

    await expect(
      prisma.stockMovement.delete({ where: { id: movement.id } }),
    ).rejects.toThrow(/STOCK_MOVEMENT_IMMUTABLE/);
  });

  it('rejects an ISSUE or a document link with the wrong shape, and a second ISSUE for the same allocation', async () => {
    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'ISSUE',
          quantityDelta: new Prisma.Decimal('2'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-issue-positive`,
          stockAllocationId: allocationId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'ISSUE',
          quantityDelta: new Prisma.Decimal('-1'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-issue-unlinked`,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'ISSUE',
          quantityDelta: new Prisma.Decimal('-1'),
          reasonCode: 'DAMAGED',
          createdByUserId: userId,
          idempotencyKey: `${runId}-issue-reason`,
          stockAllocationId: allocationId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'ISSUE',
          quantityDelta: new Prisma.Decimal('-1'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-issue-with-receipt`,
          stockAllocationId: allocationId,
          goodsReceiptLineId,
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
          idempotencyKey: `${runId}-adjustment-with-allocation`,
          stockAllocationId: allocationId,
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
          idempotencyKey: `${runId}-receipt-with-allocation`,
          goodsReceiptLineId,
          stockAllocationId: allocationId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    const issueOrder = await prisma.salesOrder.create({
      data: {
        number: `SO-ISSUE-${runId}`,
        customerId,
        warehouseId,
        status: 'ALLOCATED',
        createdByUserId: userId,
        idempotencyKey: `${runId}-so-issue`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });
    const issueAllocation = await prisma.stockAllocation.create({
      data: {
        salesOrderId: issueOrder.id,
        salesOrderLineId: issueOrder.lines[0].id,
        productId,
        locationId: spareLocationId,
        quantity: new Prisma.Decimal('1'),
        status: 'ACTIVE',
        createdByUserId: userId,
      },
    });
    const firstIssue = await prisma.stockMovement.create({
      data: {
        productId,
        locationId: spareLocationId,
        type: 'ISSUE',
        quantityDelta: new Prisma.Decimal('-1'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: `${runId}-issue-first`,
        stockAllocationId: issueAllocation.id,
      },
    });
    expect(firstIssue.stockAllocationId).toBe(issueAllocation.id);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: spareLocationId,
          type: 'ISSUE',
          quantityDelta: new Prisma.Decimal('-1'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-issue-again`,
          stockAllocationId: issueAllocation.id,
        },
      }),
    ).rejects.toThrow(/`stock_allocation_id`/);
  });

  it('keeps the constraint and unique index names from the outbound migration', async () => {
    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'customers_code_key',
          'sales_orders_number_key',
          'sales_orders_created_by_user_id_idempotency_key_key',
          'sales_order_lines_sales_order_id_line_number_key',
          'sales_order_lines_sales_order_id_product_id_key',
          'stock_allocations_sales_order_line_id_location_id_key',
          'stock_movements_stock_allocation_id_key'
        )
    `;
    const constraints = await prisma.$queryRaw<Array<{ conname: string }>>`
      SELECT conname
      FROM pg_constraint
      WHERE conname IN (
        'sales_order_lines_ordered_qty_check',
        'stock_allocations_quantity_check',
        'stock_allocations_closed_at_check',
        'stock_allocations_so_line_fkey',
        'stock_allocations_balance_fkey',
        'stock_movements_type_shape_check',
        'sales_orders_customer_id_fkey'
      )
    `;

    expect(indexes.map((row) => row.indexname).sort()).toEqual([
      'customers_code_key',
      'sales_order_lines_sales_order_id_line_number_key',
      'sales_order_lines_sales_order_id_product_id_key',
      'sales_orders_created_by_user_id_idempotency_key_key',
      'sales_orders_number_key',
      'stock_allocations_sales_order_line_id_location_id_key',
      'stock_movements_stock_allocation_id_key',
    ]);
    expect(constraints.map((row) => row.conname).sort()).toEqual([
      'sales_order_lines_ordered_qty_check',
      'sales_orders_customer_id_fkey',
      'stock_allocations_balance_fkey',
      'stock_allocations_closed_at_check',
      'stock_allocations_quantity_check',
      'stock_allocations_so_line_fkey',
      'stock_movements_type_shape_check',
    ]);
  });

  it('refuses to delete a customer that still has a sales order', async () => {
    await expect(
      prisma.customer.delete({ where: { id: customerId } }),
    ).rejects.toThrow(/sales_orders_customer_id_fkey/);
  });

  it('rejects a negative ordered quantity and a negative allocation quantity', async () => {
    await expect(
      prisma.salesOrderLine.create({
        data: {
          salesOrderId,
          lineNumber: 3,
          productId: otherProductId,
          orderedQty: new Prisma.Decimal('-1'),
        },
      }),
    ).rejects.toThrow(/sales_order_lines_ordered_qty_check/);

    const fresh = await prisma.salesOrder.create({
      data: {
        number: `SO5-${runId}`,
        customerId,
        warehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-so-5`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });
    await expect(
      prisma.stockAllocation.create({
        data: {
          salesOrderId: fresh.id,
          salesOrderLineId: fresh.lines[0].id,
          productId,
          locationId: spareLocationId,
          quantity: new Prisma.Decimal('-1'),
          status: 'ACTIVE',
          createdByUserId: userId,
        },
      }),
    ).rejects.toThrow(/stock_allocations_quantity_check/);
  });

  it('stores a consumed allocation only when it has a closed time, and rejects a zero-delta ISSUE', async () => {
    const fresh = await prisma.salesOrder.create({
      data: {
        number: `SO6-${runId}`,
        customerId,
        warehouseId,
        status: 'PICKED',
        createdByUserId: userId,
        idempotencyKey: `${runId}-so-6`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });
    const consumed = await prisma.stockAllocation.create({
      data: {
        salesOrderId: fresh.id,
        salesOrderLineId: fresh.lines[0].id,
        productId,
        locationId,
        quantity: new Prisma.Decimal('1'),
        status: 'CONSUMED',
        closedAt: new Date('2026-12-03T10:00:00.000Z'),
        createdByUserId: userId,
      },
    });
    expect(consumed.status).toBe('CONSUMED');

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId,
          type: 'ISSUE',
          quantityDelta: new Prisma.Decimal('0'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-issue-zero`,
          stockAllocationId: consumed.id,
        },
      }),
    ).rejects.toThrow(/stock_movements_delta_nonzero_check/);
  });

  it('refuses to delete an allocation, balance, or order that is still referenced', async () => {
    await expect(
      prisma.stockAllocation.delete({ where: { id: allocationId } }),
    ).rejects.toThrow(/stock_movements_stock_allocation_id_fkey/);

    await expect(
      prisma.stockBalance.delete({
        where: { productId_locationId: { productId, locationId } },
      }),
    ).rejects.toThrow(/stock_allocations_balance_fkey/);

    const linedOnly = await prisma.salesOrder.create({
      data: {
        number: `SO7-${runId}`,
        customerId,
        warehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-so-7`,
        lines: {
          create: {
            lineNumber: 1,
            productId: otherProductId,
            orderedQty: new Prisma.Decimal('1'),
          },
        },
      },
    });
    await expect(
      prisma.salesOrder.delete({ where: { id: linedOnly.id } }),
    ).rejects.toThrow(/sales_order_lines_sales_order_id_fkey/);
  });
});
