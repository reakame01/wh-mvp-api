import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

/**
 * Slice 6.1 schema invariants against real PostgreSQL.
 * No HTTP API yet: the checks live in the database.
 * Movements here do not update stock_balances, and they use bins
 * created in this file so other suites keep their ledger sums.
 */
describe('transfer schema constraints (integration)', () => {
  const prisma = new PrismaService();
  const runId = `tr-${Date.now()}`;

  let userId = '';
  let productId = '';
  let otherProductId = '';
  let viewProductId = '';
  let fromWarehouseId = '';
  let toWarehouseId = '';
  let fromBinId = '';
  let otherFromBinId = '';
  let toBinId = '';
  let sameWarehouseBinId = '';
  let viewBinId = '';
  let viewOtherBinId = '';
  let viewFromBinId = '';
  let viewFromBin2Id = '';

  beforeAll(async () => {
    await prisma.$connect();

    const user = await prisma.user.create({
      data: {
        email: `${runId}@transfer.test`,
        passwordHash: 'unused-for-transfer-schema-test',
        fullName: 'Transfer Schema Tester',
        role: 'Admin',
        isActive: true,
      },
    });
    userId = user.id;

    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Transfer Category' },
    });
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'Transfer Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
    const otherProduct = await prisma.product.create({
      data: {
        sku: `SKU2-${runId}`.slice(0, 32),
        name: 'Other Transfer Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    otherProductId = otherProduct.id;
    const viewProduct = await prisma.product.create({
      data: {
        sku: `SKUV-${runId}`.slice(0, 32),
        name: 'In Transit Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    viewProductId = viewProduct.id;

    const fromWarehouse = await prisma.warehouse.create({
      data: { code: `WHF-${runId}`.slice(0, 32), name: 'From WH' },
    });
    fromWarehouseId = fromWarehouse.id;
    const toWarehouse = await prisma.warehouse.create({
      data: { code: `WHT-${runId}`.slice(0, 32), name: 'To WH' },
    });
    toWarehouseId = toWarehouse.id;

    const fromBin = await prisma.location.create({
      data: { warehouseId: fromWarehouseId, code: 'BIN-F1', name: 'From Bin' },
    });
    fromBinId = fromBin.id;
    const otherFromBin = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: 'BIN-F2',
        name: 'Other From Bin',
      },
    });
    otherFromBinId = otherFromBin.id;
    const toBin = await prisma.location.create({
      data: { warehouseId: toWarehouseId, code: 'BIN-T1', name: 'To Bin' },
    });
    toBinId = toBin.id;
    const sameWarehouseBin = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: 'BIN-F3',
        name: 'Same Warehouse Bin',
      },
    });
    sameWarehouseBinId = sameWarehouseBin.id;
    const viewBin = await prisma.location.create({
      data: { warehouseId: toWarehouseId, code: 'BIN-VX', name: 'View Bin' },
    });
    viewBinId = viewBin.id;
    const viewOtherBin = await prisma.location.create({
      data: {
        warehouseId: toWarehouseId,
        code: 'BIN-VZ',
        name: 'View Other Bin',
      },
    });
    viewOtherBinId = viewOtherBin.id;
    const viewFromBin = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: 'BIN-VY',
        name: 'View From Bin',
      },
    });
    viewFromBinId = viewFromBin.id;
    const viewFromBin2 = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: 'BIN-VY2',
        name: 'View From Bin 2',
      },
    });
    viewFromBin2Id = viewFromBin2.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('stores a draft transfer inside one warehouse and across warehouses, and rejects a repeated number or key', async () => {
    const cross = await prisma.stockTransfer.create({
      data: {
        number: `TR-${runId}`,
        fromWarehouseId,
        toWarehouseId,
        status: 'DRAFT',
        note: 'Rebalance',
        createdByUserId: userId,
        idempotencyKey: `${runId}-draft`,
      },
    });
    expect(cross.status).toBe('DRAFT');
    expect(cross.fromWarehouseId).not.toBe(cross.toWarehouseId);

    const same = await prisma.stockTransfer.create({
      data: {
        number: `TR-SAME-${runId}`,
        fromWarehouseId,
        toWarehouseId: fromWarehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-same`,
      },
    });
    expect(same.fromWarehouseId).toBe(same.toWarehouseId);

    await expect(
      prisma.stockTransfer.create({
        data: {
          number: `TR-${runId}`,
          fromWarehouseId,
          toWarehouseId,
          status: 'DRAFT',
          createdByUserId: userId,
          idempotencyKey: `${runId}-other-key`,
        },
      }),
    ).rejects.toThrow(/`number`/);

    await expect(
      prisma.stockTransfer.create({
        data: {
          number: `TR-OTHER-${runId}`,
          fromWarehouseId,
          toWarehouseId,
          status: 'DRAFT',
          createdByUserId: userId,
          idempotencyKey: `${runId}-draft`,
        },
      }),
    ).rejects.toThrow(/created_by_user_id`,`idempotency_key/);
  });

  it('accepts the four transfer statuses and rejects an unknown one', async () => {
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: `TR-ST-${runId}`,
        fromWarehouseId,
        toWarehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-status`,
      },
    });

    const dispatchedAt = new Date('2026-12-04T01:00:00.000Z');
    const inTransit = await prisma.stockTransfer.update({
      where: { id: transfer.id },
      data: {
        status: 'IN_TRANSIT',
        dispatchedByUserId: userId,
        dispatchedAt,
      },
    });
    expect(inTransit.status).toBe('IN_TRANSIT');

    const received = await prisma.stockTransfer.update({
      where: { id: transfer.id },
      data: {
        status: 'RECEIVED',
        receivedByUserId: userId,
        receivedAt: new Date('2026-12-04T02:00:00.000Z'),
      },
    });
    expect(received.status).toBe('RECEIVED');

    const cancelled = await prisma.stockTransfer.create({
      data: {
        number: `TR-CX-${runId}`,
        fromWarehouseId,
        toWarehouseId,
        status: 'CANCELLED',
        createdByUserId: userId,
        idempotencyKey: `${runId}-cancelled`,
        cancelledByUserId: userId,
        cancelledAt: new Date('2026-12-04T03:00:00.000Z'),
      },
    });
    expect(cancelled.status).toBe('CANCELLED');

    await expect(
      prisma.$executeRaw`
        UPDATE "stock_transfers"
        SET "status" = 'NOPE'
        WHERE "id" = ${transfer.id}
      `,
    ).rejects.toThrow(/StockTransferStatus/);
  });

  it('rejects evidence that does not match the status, in both directions', async () => {
    const base = {
      fromWarehouseId,
      toWarehouseId,
      createdByUserId: userId,
    };
    const at = new Date('2026-12-04T04:00:00.000Z');

    await expect(
      prisma.stockTransfer.create({
        data: {
          ...base,
          number: `TR-E1-${runId}`,
          status: 'IN_TRANSIT',
          idempotencyKey: `${runId}-e1`,
        },
      }),
    ).rejects.toThrow(/stock_transfers_dispatched_at_check/);

    await expect(
      prisma.stockTransfer.create({
        data: {
          ...base,
          number: `TR-E2-${runId}`,
          status: 'DRAFT',
          idempotencyKey: `${runId}-e2`,
          dispatchedByUserId: userId,
          dispatchedAt: at,
        },
      }),
    ).rejects.toThrow(/stock_transfers_dispatched_at_check/);

    await expect(
      prisma.stockTransfer.create({
        data: {
          ...base,
          number: `TR-E3-${runId}`,
          status: 'RECEIVED',
          idempotencyKey: `${runId}-e3`,
          dispatchedByUserId: userId,
          dispatchedAt: at,
        },
      }),
    ).rejects.toThrow(/stock_transfers_received_at_check/);

    await expect(
      prisma.stockTransfer.create({
        data: {
          ...base,
          number: `TR-E4-${runId}`,
          status: 'CANCELLED',
          idempotencyKey: `${runId}-e4`,
        },
      }),
    ).rejects.toThrow(/stock_transfers_cancelled_at_check/);

    await expect(
      prisma.stockTransfer.create({
        data: {
          ...base,
          number: `TR-E5-${runId}`,
          status: 'DRAFT',
          idempotencyKey: `${runId}-e5`,
          cancelledByUserId: userId,
          cancelledAt: at,
        },
      }),
    ).rejects.toThrow(/stock_transfers_cancelled_at_check/);

    await expect(
      prisma.stockTransfer.create({
        data: {
          ...base,
          number: `TR-E6-${runId}`,
          status: 'IN_TRANSIT',
          idempotencyKey: `${runId}-e6`,
          dispatchedAt: at,
        },
      }),
    ).rejects.toThrow(/stock_transfers_dispatched_by_check/);

    await expect(
      prisma.stockTransfer.create({
        data: {
          ...base,
          number: `TR-E7-${runId}`,
          status: 'RECEIVED',
          idempotencyKey: `${runId}-e7`,
          dispatchedByUserId: userId,
          dispatchedAt: at,
          receivedAt: at,
        },
      }),
    ).rejects.toThrow(/stock_transfers_received_by_check/);

    await expect(
      prisma.stockTransfer.create({
        data: {
          ...base,
          number: `TR-E8-${runId}`,
          status: 'CANCELLED',
          idempotencyKey: `${runId}-e8`,
          cancelledAt: at,
        },
      }),
    ).rejects.toThrow(/stock_transfers_cancelled_by_check/);
  });

  it('stores a positive line between two bins and rejects a bad quantity, the same bin, or a repeated line', async () => {
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: `TR-LN-${runId}`,
        fromWarehouseId,
        toWarehouseId: fromWarehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-lines`,
        lines: {
          create: [
            {
              lineNumber: 1,
              productId,
              fromLocationId: fromBinId,
              toLocationId: sameWarehouseBinId,
              quantity: new Prisma.Decimal('3'),
            },
            {
              lineNumber: 2,
              productId,
              fromLocationId: otherFromBinId,
              toLocationId: sameWarehouseBinId,
              quantity: new Prisma.Decimal('1'),
            },
          ],
        },
      },
      include: { lines: true },
    });
    expect(transfer.lines).toHaveLength(2);

    await expect(
      prisma.stockTransferLine.create({
        data: {
          stockTransferId: transfer.id,
          lineNumber: 3,
          productId: otherProductId,
          fromLocationId: fromBinId,
          toLocationId: sameWarehouseBinId,
          quantity: new Prisma.Decimal('0'),
        },
      }),
    ).rejects.toThrow(/stock_transfer_lines_quantity_check/);

    await expect(
      prisma.stockTransferLine.create({
        data: {
          stockTransferId: transfer.id,
          lineNumber: 4,
          productId: otherProductId,
          fromLocationId: fromBinId,
          toLocationId: sameWarehouseBinId,
          quantity: new Prisma.Decimal('-1'),
        },
      }),
    ).rejects.toThrow(/stock_transfer_lines_quantity_check/);

    await expect(
      prisma.stockTransferLine.create({
        data: {
          stockTransferId: transfer.id,
          lineNumber: 5,
          productId: otherProductId,
          fromLocationId: fromBinId,
          toLocationId: fromBinId,
          quantity: new Prisma.Decimal('1'),
        },
      }),
    ).rejects.toThrow(/stock_transfer_lines_locations_check/);

    await expect(
      prisma.stockTransferLine.create({
        data: {
          stockTransferId: transfer.id,
          lineNumber: 1,
          productId: otherProductId,
          fromLocationId: fromBinId,
          toLocationId: toBinId,
          quantity: new Prisma.Decimal('1'),
        },
      }),
    ).rejects.toThrow(/stock_transfer_id`,`line_number/);

    await expect(
      prisma.stockTransferLine.create({
        data: {
          stockTransferId: transfer.id,
          lineNumber: 6,
          productId,
          fromLocationId: fromBinId,
          toLocationId: toBinId,
          quantity: new Prisma.Decimal('1'),
        },
      }),
    ).rejects.toThrow(/product_id`,`from_location_id/);
  });

  it('stores one TRANSFER_OUT and one TRANSFER_IN for a line and blocks changes', async () => {
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: `TR-MV-${runId}`,
        fromWarehouseId,
        toWarehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-move`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            fromLocationId: fromBinId,
            toLocationId: toBinId,
            quantity: new Prisma.Decimal('3'),
          },
        },
      },
      include: { lines: true },
    });
    const lineId = transfer.lines[0].id;

    const out = await prisma.stockMovement.create({
      data: {
        productId,
        locationId: fromBinId,
        type: 'TRANSFER_OUT',
        quantityDelta: new Prisma.Decimal('-3'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: `transfer-out:${lineId}`,
        stockTransferLineId: lineId,
      },
    });
    const inn = await prisma.stockMovement.create({
      data: {
        productId,
        locationId: toBinId,
        type: 'TRANSFER_IN',
        quantityDelta: new Prisma.Decimal('3'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: `transfer-in:${lineId}`,
        stockTransferLineId: lineId,
      },
    });
    expect(out.type).toBe('TRANSFER_OUT');
    expect(out.quantityDelta.toFixed(4)).toBe('-3.0000');
    expect(inn.type).toBe('TRANSFER_IN');
    expect(inn.stockTransferLineId).toBe(lineId);

    await expect(
      prisma.stockMovement.update({
        where: { id: out.id },
        data: { note: 'changed' },
      }),
    ).rejects.toThrow(/STOCK_MOVEMENT_IMMUTABLE/);

    await expect(
      prisma.stockMovement.delete({ where: { id: inn.id } }),
    ).rejects.toThrow(/STOCK_MOVEMENT_IMMUTABLE/);
  });

  it('rejects a transfer movement with the wrong shape and a second movement of the same type', async () => {
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: `TR-SH-${runId}`,
        fromWarehouseId,
        toWarehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-shape`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            fromLocationId: otherFromBinId,
            toLocationId: toBinId,
            quantity: new Prisma.Decimal('2'),
          },
        },
      },
      include: { lines: true },
    });
    const lineId = transfer.lines[0].id;

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: otherFromBinId,
          type: 'TRANSFER_OUT',
          quantityDelta: new Prisma.Decimal('2'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-out-positive`,
          stockTransferLineId: lineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: toBinId,
          type: 'TRANSFER_IN',
          quantityDelta: new Prisma.Decimal('-2'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-in-negative`,
          stockTransferLineId: lineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: otherFromBinId,
          type: 'TRANSFER_OUT',
          quantityDelta: new Prisma.Decimal('-2'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-out-unlinked`,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: otherFromBinId,
          type: 'TRANSFER_OUT',
          quantityDelta: new Prisma.Decimal('-2'),
          reasonCode: 'DAMAGED',
          createdByUserId: userId,
          idempotencyKey: `${runId}-out-reason`,
          stockTransferLineId: lineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: otherFromBinId,
          type: 'ADJUSTMENT',
          quantityDelta: new Prisma.Decimal('-1'),
          reasonCode: 'DAMAGED',
          createdByUserId: userId,
          idempotencyKey: `${runId}-adj-linked`,
          stockTransferLineId: lineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    const posted = await prisma.stockMovement.create({
      data: {
        productId,
        locationId: otherFromBinId,
        type: 'TRANSFER_OUT',
        quantityDelta: new Prisma.Decimal('-2'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: `${runId}-out-ok`,
        stockTransferLineId: lineId,
      },
    });
    expect(posted.type).toBe('TRANSFER_OUT');

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: otherFromBinId,
          type: 'TRANSFER_OUT',
          quantityDelta: new Prisma.Decimal('-2'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-out-again`,
          stockTransferLineId: lineId,
        },
      }),
    ).rejects.toThrow(/stock_transfer_line_id`,`type/);
  });

  it('refuses to delete a transfer, line, location, or product that is still referenced', async () => {
    const category = await prisma.category.findFirstOrThrow({
      where: { code: `CAT-${runId}`.slice(0, 32) },
    });
    const product = await prisma.product.create({
      data: {
        sku: `SKUD-${runId}`.slice(0, 32),
        name: 'Delete Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    const bin = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: 'BIN-DEL',
        name: 'Delete Bin',
      },
    });
    const dest = await prisma.location.create({
      data: {
        warehouseId: toWarehouseId,
        code: 'BIN-DE2',
        name: 'Delete Dest',
      },
    });
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: `TR-DEL-${runId}`,
        fromWarehouseId,
        toWarehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-delete`,
        lines: {
          create: {
            lineNumber: 1,
            productId: product.id,
            fromLocationId: bin.id,
            toLocationId: dest.id,
            quantity: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });

    await expect(
      prisma.stockTransfer.delete({ where: { id: transfer.id } }),
    ).rejects.toThrow(/stock_transfer_lines_stock_transfer_id_fkey/);

    await prisma.stockMovement.create({
      data: {
        productId: product.id,
        locationId: bin.id,
        type: 'TRANSFER_OUT',
        quantityDelta: new Prisma.Decimal('-1'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: `${runId}-del-out`,
        stockTransferLineId: transfer.lines[0].id,
      },
    });

    await expect(
      prisma.stockTransferLine.delete({ where: { id: transfer.lines[0].id } }),
    ).rejects.toThrow(/stock_movements_stock_transfer_line_id_fkey/);

    await expect(
      prisma.location.delete({ where: { id: bin.id } }),
    ).rejects.toThrow(/location_id_fkey/);

    await expect(
      prisma.product.delete({ where: { id: product.id } }),
    ).rejects.toThrow(/product_id_fkey/);
  });

  it('keeps the constraint and unique index names from the transfer migration', async () => {
    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'stock_transfers_number_key',
          'stock_transfers_created_by_user_id_idempotency_key_key',
          'stock_transfers_status_idx',
          'stock_transfer_lines_stock_transfer_id_line_number_key',
          'stock_transfer_lines_stock_transfer_id_product_id_from_loca_key',
          'stock_movements_stock_transfer_line_id_type_key'
        )
    `;
    const constraints = await prisma.$queryRaw<Array<{ conname: string }>>`
      SELECT conname
      FROM pg_constraint
      WHERE conname IN (
        'stock_transfer_lines_quantity_check',
        'stock_transfer_lines_locations_check',
        'stock_transfers_dispatched_at_check',
        'stock_transfers_received_at_check',
        'stock_transfers_cancelled_at_check',
        'stock_transfers_dispatched_by_check',
        'stock_transfers_received_by_check',
        'stock_transfers_cancelled_by_check',
        'stock_movements_type_shape_check',
        'stock_movements_stock_transfer_line_id_fkey'
      )
    `;

    expect(indexes.map((row) => row.indexname).sort()).toEqual([
      'stock_movements_stock_transfer_line_id_type_key',
      'stock_transfer_lines_stock_transfer_id_line_number_key',
      'stock_transfer_lines_stock_transfer_id_product_id_from_loca_key',
      'stock_transfers_created_by_user_id_idempotency_key_key',
      'stock_transfers_number_key',
      'stock_transfers_status_idx',
    ]);
    expect(constraints.map((row) => row.conname).sort()).toEqual([
      'stock_movements_stock_transfer_line_id_fkey',
      'stock_movements_type_shape_check',
      'stock_transfer_lines_locations_check',
      'stock_transfer_lines_quantity_check',
      'stock_transfers_cancelled_at_check',
      'stock_transfers_cancelled_by_check',
      'stock_transfers_dispatched_at_check',
      'stock_transfers_dispatched_by_check',
      'stock_transfers_received_at_check',
      'stock_transfers_received_by_check',
    ]);
  });

  it('sums only in-transit lines per product and destination bin', async () => {
    const older = new Date('2026-12-01T00:00:00.000Z');
    const newer = new Date('2026-12-02T00:00:00.000Z');
    const header = {
      fromWarehouseId,
      toWarehouseId,
      createdByUserId: userId,
    };

    await prisma.stockTransfer.create({
      data: {
        ...header,
        number: `TR-V1-${runId}`,
        status: 'IN_TRANSIT',
        idempotencyKey: `${runId}-v1`,
        dispatchedByUserId: userId,
        dispatchedAt: older,
        lines: {
          create: [
            {
              lineNumber: 1,
              productId: viewProductId,
              fromLocationId: viewFromBinId,
              toLocationId: viewBinId,
              quantity: new Prisma.Decimal('2'),
            },
            {
              lineNumber: 2,
              productId: viewProductId,
              fromLocationId: viewFromBin2Id,
              toLocationId: viewOtherBinId,
              quantity: new Prisma.Decimal('8'),
            },
          ],
        },
      },
    });
    await prisma.stockTransfer.create({
      data: {
        ...header,
        number: `TR-V2-${runId}`,
        status: 'IN_TRANSIT',
        idempotencyKey: `${runId}-v2`,
        dispatchedByUserId: userId,
        dispatchedAt: newer,
        lines: {
          create: {
            lineNumber: 1,
            productId: viewProductId,
            fromLocationId: viewFromBinId,
            toLocationId: viewBinId,
            quantity: new Prisma.Decimal('3'),
          },
        },
      },
    });
    await prisma.stockTransfer.create({
      data: {
        ...header,
        number: `TR-VD-${runId}`,
        status: 'DRAFT',
        idempotencyKey: `${runId}-vd`,
        lines: {
          create: {
            lineNumber: 1,
            productId: viewProductId,
            fromLocationId: viewFromBinId,
            toLocationId: viewBinId,
            quantity: new Prisma.Decimal('9'),
          },
        },
      },
    });
    await prisma.stockTransfer.create({
      data: {
        ...header,
        number: `TR-VR-${runId}`,
        status: 'RECEIVED',
        idempotencyKey: `${runId}-vr`,
        dispatchedByUserId: userId,
        dispatchedAt: older,
        receivedByUserId: userId,
        receivedAt: newer,
        lines: {
          create: {
            lineNumber: 1,
            productId: viewProductId,
            fromLocationId: viewFromBinId,
            toLocationId: viewBinId,
            quantity: new Prisma.Decimal('7'),
          },
        },
      },
    });
    await prisma.stockTransfer.create({
      data: {
        ...header,
        number: `TR-VC-${runId}`,
        status: 'CANCELLED',
        idempotencyKey: `${runId}-vc`,
        cancelledByUserId: userId,
        cancelledAt: newer,
        lines: {
          create: {
            lineNumber: 1,
            productId: viewProductId,
            fromLocationId: viewFromBinId,
            toLocationId: viewBinId,
            quantity: new Prisma.Decimal('4'),
          },
        },
      },
    });

    const rows = await prisma.$queryRaw<
      Array<{
        to_location_id: string;
        quantity: Prisma.Decimal;
        transfer_count: bigint;
        oldest_dispatched_at: Date;
      }>
    >`
      SELECT to_location_id, quantity, transfer_count, oldest_dispatched_at
      FROM stock_in_transit
      WHERE product_id = ${viewProductId}
      ORDER BY quantity
    `;

    expect(rows).toHaveLength(2);
    expect(new Prisma.Decimal(rows[0].quantity).toFixed(4)).toBe('5.0000');
    expect(rows[0].to_location_id).toBe(viewBinId);
    expect(Number(rows[0].transfer_count)).toBe(2);
    expect(rows[0].oldest_dispatched_at.toISOString()).toBe(
      older.toISOString(),
    );
    expect(new Prisma.Decimal(rows[1].quantity).toFixed(4)).toBe('8.0000');
    expect(rows[1].to_location_id).toBe(viewOtherBinId);
    expect(Number(rows[1].transfer_count)).toBe(1);
  });

  it('stores the smallest positive line quantity', async () => {
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: `TR-MIN-${runId}`,
        fromWarehouseId,
        toWarehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-min`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            fromLocationId: fromBinId,
            toLocationId: toBinId,
            quantity: new Prisma.Decimal('0.0001'),
          },
        },
      },
      include: { lines: true },
    });
    expect(transfer.lines[0].quantity.toFixed(4)).toBe('0.0001');
  });

  it('rejects a transfer movement that also points at another document, and a receipt or issue that points at a transfer line', async () => {
    const supplier = await prisma.supplier.create({
      data: { code: `SUP-${runId}`.slice(0, 32), name: 'Transfer Supplier' },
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
            locationId: toBinId,
            quantityReceived: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });
    const customer = await prisma.customer.create({
      data: { code: `CUS-${runId}`.slice(0, 32), name: 'Transfer Customer' },
    });
    const salesOrder = await prisma.salesOrder.create({
      data: {
        number: `SO-${runId}`,
        customerId: customer.id,
        warehouseId: fromWarehouseId,
        status: 'ALLOCATED',
        createdByUserId: userId,
        idempotencyKey: `${runId}-so`,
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
    await prisma.stockBalance.create({
      data: {
        productId,
        locationId: fromBinId,
        onHand: new Prisma.Decimal('1'),
        reserved: new Prisma.Decimal('0'),
      },
    });
    const allocation = await prisma.stockAllocation.create({
      data: {
        salesOrderId: salesOrder.id,
        salesOrderLineId: salesOrder.lines[0].id,
        productId,
        locationId: fromBinId,
        quantity: new Prisma.Decimal('1'),
        status: 'ACTIVE',
        createdByUserId: userId,
      },
    });
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: `TR-X-${runId}`,
        fromWarehouseId,
        toWarehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `${runId}-cross`,
        lines: {
          create: {
            lineNumber: 1,
            productId: otherProductId,
            fromLocationId: otherFromBinId,
            toLocationId: toBinId,
            quantity: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });
    const lineId = transfer.lines[0].id;
    const movement = {
      productId: otherProductId,
      locationId: otherFromBinId,
      quantityDelta: new Prisma.Decimal('-1'),
      reasonCode: null,
      createdByUserId: userId,
      stockTransferLineId: lineId,
    };

    await expect(
      prisma.stockMovement.create({
        data: {
          ...movement,
          type: 'TRANSFER_OUT',
          idempotencyKey: `${runId}-out-grn`,
          goodsReceiptLineId: receipt.lines[0].id,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          ...movement,
          type: 'TRANSFER_OUT',
          idempotencyKey: `${runId}-out-alloc`,
          stockAllocationId: allocation.id,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          ...movement,
          type: 'TRANSFER_OUT',
          idempotencyKey: `${runId}-out-zero`,
          quantityDelta: new Prisma.Decimal('0'),
        },
      }),
    ).rejects.toThrow(/stock_movements_delta_nonzero_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: toBinId,
          type: 'RECEIPT',
          quantityDelta: new Prisma.Decimal('1'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-receipt-line`,
          goodsReceiptLineId: receipt.lines[0].id,
          stockTransferLineId: lineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: fromBinId,
          type: 'ISSUE',
          quantityDelta: new Prisma.Decimal('-1'),
          reasonCode: null,
          createdByUserId: userId,
          idempotencyKey: `${runId}-issue-line`,
          stockAllocationId: allocation.id,
          stockTransferLineId: lineId,
        },
      }),
    ).rejects.toThrow(/stock_movements_type_shape_check/);
  });
});
