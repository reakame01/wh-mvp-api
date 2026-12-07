import { Prisma } from '@prisma/client';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';

/**
 * Slice 8.1 schema invariants against real PostgreSQL.
 * No new HTTP behavior: the checks live in the database.
 * Movements here do not update stock_balances, and they use bins
 * created in this file so other suites keep their ledger sums.
 * Inserts that set the new columns go through SQL, because the
 * Prisma client does not know those columns until the migration.
 */
describe('adjustment schema constraints (integration)', () => {
  const prisma = new PrismaService();
  const runId = `as-${Date.now()}`;

  let userId = '';
  let productId = '';
  let otherProductId = '';
  let warehouseId = '';
  let binId = '';
  let otherBinId = '';
  let seq = 0;

  function nextId(label: string): string {
    seq += 1;
    return `${runId}-${label}-${seq}`;
  }

  beforeAll(async () => {
    await prisma.$connect();

    const user = await prisma.user.create({
      data: {
        email: `${runId}@adjustment-schema.test`,
        passwordHash: 'unused-for-adjustment-schema-test',
        fullName: 'Adjustment Schema Tester',
        role: 'Admin',
        isActive: true,
      },
    });
    userId = user.id;

    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Adjustment Schema' },
    });
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'Counted Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
    const other = await prisma.product.create({
      data: {
        sku: `SKU2-${runId}`.slice(0, 32),
        name: 'Other Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    otherProductId = other.id;

    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Adjustment Schema WH' },
    });
    warehouseId = warehouse.id;
    const bin = await prisma.location.create({
      data: { warehouseId, code: 'BIN-A1', name: 'Schema Bin' },
    });
    binId = bin.id;
    const otherBin = await prisma.location.create({
      data: { warehouseId, code: 'BIN-A2', name: 'Other Schema Bin' },
    });
    otherBinId = otherBin.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function insertMovement(input: {
    id?: string;
    productId: string;
    locationId: string;
    type: 'ADJUSTMENT' | 'TRANSFER_OUT';
    quantityDelta: string;
    reasonCode: string | null;
    stockTransferLineId?: string | null;
    countedQuantity: string | null;
    reversesMovementId: string | null;
  }): Promise<string> {
    const id = input.id ?? nextId('mv');
    const reason =
      input.reasonCode === null
        ? Prisma.sql`NULL`
        : Prisma.sql`${input.reasonCode}::"AdjustmentReasonCode"`;
    const line =
      input.stockTransferLineId == null
        ? Prisma.sql`NULL`
        : Prisma.sql`${input.stockTransferLineId}`;
    const counted =
      input.countedQuantity === null
        ? Prisma.sql`NULL`
        : Prisma.sql`${input.countedQuantity}::decimal`;
    const reverses =
      input.reversesMovementId === null
        ? Prisma.sql`NULL`
        : Prisma.sql`${input.reversesMovementId}`;

    await prisma.$executeRaw`
      INSERT INTO "stock_movements" (
        "id", "product_id", "location_id", "type", "quantity_delta", "reason_code",
        "created_by_user_id", "idempotency_key", "stock_transfer_line_id",
        "counted_quantity", "reverses_movement_id"
      ) VALUES (
        ${id},
        ${input.productId},
        ${input.locationId},
        ${input.type}::"StockMovementType",
        ${input.quantityDelta}::decimal,
        ${reason},
        ${userId},
        ${nextId('key')},
        ${line},
        ${counted},
        ${reverses}
      )
    `;
    return id;
  }

  async function plainAdjustment(quantityDelta: string): Promise<string> {
    const row = await prisma.stockMovement.create({
      data: {
        productId,
        locationId: binId,
        type: 'ADJUSTMENT',
        quantityDelta: new Prisma.Decimal(quantityDelta),
        reasonCode: 'FOUND',
        createdByUserId: userId,
        idempotencyKey: nextId('plain'),
      },
    });
    return row.id;
  }

  async function transferOutLine(): Promise<string> {
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: nextId('TR').slice(0, 32),
        fromWarehouseId: warehouseId,
        toWarehouseId: warehouseId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: nextId('tr'),
        lines: {
          create: {
            lineNumber: 1,
            productId,
            fromLocationId: binId,
            toLocationId: otherBinId,
            quantity: new Prisma.Decimal('1'),
          },
        },
      },
      include: { lines: true },
    });
    return transfer.lines[0].id;
  }

  it('leaves the new columns null on movements created before the migration', async () => {
    const rows = await prisma.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(*)::int AS n
      FROM "stock_movements" AS m
      WHERE m."created_at" < (
        SELECT "finished_at"
        FROM "_prisma_migrations"
        WHERE "migration_name" = '20261207190000_stock_movement_count_reversal'
      )
      AND (
        m."counted_quantity" IS NOT NULL
        OR m."reverses_movement_id" IS NOT NULL
      )
    `;
    expect(rows[0].n).toBe(0);
  });

  it('stores a count of 7 and a count of 0 on an adjustment', async () => {
    const seven = await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-1.0000',
      reasonCode: 'MISCOUNT',
      countedQuantity: '7.0000',
      reversesMovementId: null,
    });
    const zero = await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-1.0000',
      reasonCode: 'MISCOUNT',
      countedQuantity: '0.0000',
      reversesMovementId: null,
    });

    const rows = await prisma.$queryRaw<
      Array<{ id: string; counted_quantity: Prisma.Decimal }>
    >`
      SELECT "id", "counted_quantity"
      FROM "stock_movements"
      WHERE "id" IN (${seven}, ${zero})
    `;
    const byId = new Map(
      rows.map((row) => [row.id, row.counted_quantity.toFixed(4)]),
    );
    expect(byId.get(seven)).toBe('7.0000');
    expect(byId.get(zero)).toBe('0.0000');
  });

  it('rejects a negative counted quantity', async () => {
    await expect(
      insertMovement({
        productId,
        locationId: binId,
        type: 'ADJUSTMENT',
        quantityDelta: '-1.0000',
        reasonCode: 'MISCOUNT',
        countedQuantity: '-1.0000',
        reversesMovementId: null,
      }),
    ).rejects.toThrow(/stock_movements_counted_quantity_check/);
  });

  it('rejects a counted quantity on a transfer movement', async () => {
    const lineId = await transferOutLine();
    await expect(
      insertMovement({
        productId,
        locationId: binId,
        type: 'TRANSFER_OUT',
        quantityDelta: '-1.0000',
        reasonCode: null,
        stockTransferLineId: lineId,
        countedQuantity: '5.0000',
        reversesMovementId: null,
      }),
    ).rejects.toThrow(/stock_movements_counted_quantity_check/);
  });

  it('stores one reversal that mirrors its adjustment', async () => {
    const originalId = await plainAdjustment('5.0000');
    const reversalId = await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-5.0000',
      reasonCode: 'FOUND',
      countedQuantity: null,
      reversesMovementId: originalId,
    });

    const rows = await prisma.$queryRaw<
      Array<{ reverses_movement_id: string }>
    >`
      SELECT "reverses_movement_id"
      FROM "stock_movements"
      WHERE "id" = ${reversalId}
    `;
    expect(rows[0].reverses_movement_id).toBe(originalId);
  });

  it('rejects a second reversal of the same adjustment', async () => {
    const originalId = await plainAdjustment('5.0000');
    await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-5.0000',
      reasonCode: 'FOUND',
      countedQuantity: null,
      reversesMovementId: originalId,
    });

    await expect(
      prisma.stockMovement.create({
        data: {
          productId,
          locationId: binId,
          type: 'ADJUSTMENT',
          quantityDelta: new Prisma.Decimal('-5'),
          reasonCode: 'FOUND',
          createdByUserId: userId,
          idempotencyKey: nextId('dup'),
          reversesMovementId: originalId,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects a reversal whose delta, product, or location does not mirror the target', async () => {
    const originalId = await plainAdjustment('5.0000');
    const wrongDelta = {
      productId,
      locationId: binId,
      type: 'ADJUSTMENT' as const,
      reasonCode: 'FOUND',
      countedQuantity: null,
      reversesMovementId: originalId,
    };

    await expect(
      insertMovement({ ...wrongDelta, quantityDelta: '-4.0000' }),
    ).rejects.toThrow(/STOCK_REVERSAL_SHAPE/);
    await expect(
      insertMovement({ ...wrongDelta, quantityDelta: '5.0000' }),
    ).rejects.toThrow(/STOCK_REVERSAL_SHAPE/);
    await expect(
      insertMovement({
        ...wrongDelta,
        productId: otherProductId,
        quantityDelta: '-5.0000',
      }),
    ).rejects.toThrow(/STOCK_REVERSAL_SHAPE/);
    await expect(
      insertMovement({
        ...wrongDelta,
        locationId: otherBinId,
        quantityDelta: '-5.0000',
      }),
    ).rejects.toThrow(/STOCK_REVERSAL_SHAPE/);
  });

  it('rejects reversing a reversal or a transfer movement', async () => {
    const originalId = await plainAdjustment('5.0000');
    const reversalId = await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-5.0000',
      reasonCode: 'FOUND',
      countedQuantity: null,
      reversesMovementId: originalId,
    });
    await expect(
      insertMovement({
        productId,
        locationId: binId,
        type: 'ADJUSTMENT',
        quantityDelta: '5.0000',
        reasonCode: 'FOUND',
        countedQuantity: null,
        reversesMovementId: reversalId,
      }),
    ).rejects.toThrow(/STOCK_REVERSAL_SHAPE/);

    const lineId = await transferOutLine();
    const transferMove = await prisma.stockMovement.create({
      data: {
        productId,
        locationId: binId,
        type: 'TRANSFER_OUT',
        quantityDelta: new Prisma.Decimal('-1'),
        reasonCode: null,
        createdByUserId: userId,
        idempotencyKey: nextId('tout'),
        stockTransferLineId: lineId,
      },
    });
    await expect(
      insertMovement({
        productId,
        locationId: binId,
        type: 'ADJUSTMENT',
        quantityDelta: '1.0000',
        reasonCode: 'FOUND',
        countedQuantity: null,
        reversesMovementId: transferMove.id,
      }),
    ).rejects.toThrow(/STOCK_REVERSAL_SHAPE/);
  });

  it('rejects a reversal that also stores a count or points at itself', async () => {
    const originalId = await plainAdjustment('5.0000');
    await expect(
      insertMovement({
        productId,
        locationId: binId,
        type: 'ADJUSTMENT',
        quantityDelta: '-5.0000',
        reasonCode: 'FOUND',
        countedQuantity: '1.0000',
        reversesMovementId: originalId,
      }),
    ).rejects.toThrow(/stock_movements_reversal_check/);

    const selfId = nextId('self');
    await expect(
      insertMovement({
        id: selfId,
        productId,
        locationId: binId,
        type: 'ADJUSTMENT',
        quantityDelta: '-5.0000',
        reasonCode: 'FOUND',
        countedQuantity: null,
        reversesMovementId: selfId,
      }),
    ).rejects.toThrow(/stock_movements_reversal_check/);
  });

  it('rejects a reversal that points at a movement which does not exist', async () => {
    await expect(
      insertMovement({
        productId,
        locationId: binId,
        type: 'ADJUSTMENT',
        quantityDelta: '-5.0000',
        reasonCode: 'FOUND',
        countedQuantity: null,
        reversesMovementId: nextId('missing'),
      }),
    ).rejects.toThrow(/stock_movements_reverses_movement_id_fkey/);
  });

  it('still rejects updates and deletes of a count and a reversal', async () => {
    const countedId = await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-1.0000',
      reasonCode: 'MISCOUNT',
      countedQuantity: '7.0000',
      reversesMovementId: null,
    });
    await expect(
      prisma.stockMovement.update({
        where: { id: countedId },
        data: { note: 'changed' },
      }),
    ).rejects.toThrow(/STOCK_MOVEMENT_IMMUTABLE/);

    const originalId = await plainAdjustment('5.0000');
    const reversalId = await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-5.0000',
      reasonCode: 'FOUND',
      countedQuantity: null,
      reversesMovementId: originalId,
    });
    await expect(
      prisma.stockMovement.delete({ where: { id: reversalId } }),
    ).rejects.toThrow(/STOCK_MOVEMENT_IMMUTABLE/);
  });

  it('maps a posted adjustment with the new fields null', async () => {
    const bin = await prisma.location.create({
      data: { warehouseId, code: 'BIN-MAP', name: 'Mapped Bin' },
    });
    const repo = new PrismaStockLedgerRepository(prisma);
    const result = await repo.persistAdjustment({
      productId,
      locationId: bin.id,
      quantityDelta: '1.0000',
      reasonCode: 'FOUND',
      note: null,
      actor: { userId, role: 'Admin' },
      idempotencyKey: nextId('map'),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.movement.countedQuantity).toBeNull();
    expect(result.movement.reversesMovementId).toBeNull();
    expect(result.movement.reversedByMovementId).toBeNull();
  });

  it('maps a stored count and the reversal link', async () => {
    const countedId = await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-1.0000',
      reasonCode: 'MISCOUNT',
      countedQuantity: '7.0000',
      reversesMovementId: null,
    });
    const originalId = await plainAdjustment('2.0000');
    const reversalId = await insertMovement({
      productId,
      locationId: binId,
      type: 'ADJUSTMENT',
      quantityDelta: '-2.0000',
      reasonCode: 'FOUND',
      countedQuantity: null,
      reversesMovementId: originalId,
    });

    const repo = new PrismaStockLedgerRepository(prisma);
    const page = await repo.listMovements({
      page: 1,
      pageSize: 100,
      productId,
      locationId: binId,
    });
    const counted = page.items.find((item) => item.id === countedId);
    const reversal = page.items.find((item) => item.id === reversalId);

    expect(counted?.countedQuantity).toBe('7.0000');
    expect(counted?.reversesMovementId).toBeNull();
    expect(counted?.reversedByMovementId).toBeNull();
    expect(reversal?.countedQuantity).toBeNull();
    expect(reversal?.reversesMovementId).toBe(originalId);
    expect(reversal?.reversedByMovementId).toBeNull();
  });
});
