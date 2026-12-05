import { GetDashboardSummaryUseCase } from '../src/application/dashboard/get-dashboard-summary.use-case';
import { PrismaDashboardRepository } from '../src/infrastructure/dashboard/prisma-dashboard.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

function cents(value: string): bigint {
  const [whole, fraction = '00'] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
}

describe('dashboard summary (integration)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaDashboardRepository(prisma);
  const useCase = new GetDashboardSummaryUseCase(repository);
  const runId = `ds-${Date.now()}`;

  let userId = '';
  let categoryId = '';
  let supplierId = '';
  let customerId = '';
  let warehouseId = '';
  let otherWarehouseId = '';
  let binId = '';
  let otherBinId = '';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@dashboard.test`,
        passwordHash: 'unused',
        fullName: 'Dashboard',
        role: 'Manager',
      },
    });
    userId = user.id;
    const category = await prisma.category.create({
      data: { code: `C-${runId}`.slice(0, 32), name: 'Dash' },
    });
    categoryId = category.id;
    const supplier = await prisma.supplier.create({
      data: { code: `S-${runId}`.slice(0, 32), name: 'Dash supplier' },
    });
    supplierId = supplier.id;
    const customer = await prisma.customer.create({
      data: { code: `U-${runId}`.slice(0, 32), name: 'Dash customer' },
    });
    customerId = customer.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `W-${runId}`.slice(0, 32), name: 'Dash' },
    });
    warehouseId = warehouse.id;
    const other = await prisma.warehouse.create({
      data: { code: `X-${runId}`.slice(0, 32), name: 'Other', isActive: false },
    });
    otherWarehouseId = other.id;
    const bin = await prisma.location.create({
      data: { warehouseId, code: 'A1', name: 'A1' },
    });
    binId = bin.id;
    const otherBin = await prisma.location.create({
      data: { warehouseId: otherWarehouseId, code: 'B1', name: 'B1' },
    });
    otherBinId = otherBin.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('values on-hand and in-transit stock in one warehouse and ignores other stock', async () => {
    const costly = await product('12.5000', '1');
    const awkward = await product('3.3333', '1');
    const free = await product('0', '1');
    const elsewhere = await product('10', '1');
    await balance(costly, binId, '4');
    await balance(awkward, binId, '3');
    await balance(free, binId, '5');
    await balance(elsewhere, otherBinId, '9');
    await transfer('IN_TRANSIT', costly, '2');
    await transfer('DRAFT', costly, '7');
    await transfer('RECEIVED', costly, '8');

    const summary = await useCase.execute({ warehouseId });
    expect(summary.stockValue.onHand).toBe('60.00');
    expect(summary.stockValue.inTransit).toBe('25.00');
    expect(summary.stockValue.productsWithStockWithoutCost).toBe(1);
    expect(summary.currency).toBe('THB');
    expect(summary.warehouseId).toBe(warehouseId);

    const before = cents((await useCase.execute({})).stockValue.onHand);
    const added = await product('10', '1');
    await balance(added, binId, '1');
    const after = cents((await useCase.execute({})).stockValue.onHand);
    expect(after - before).toBe(1000n);
  });

  it('reads repeatable read and read only from inside the snapshot', async () => {
    const raw = await repository.readSummary(warehouseId);
    expect(raw?.consistency).toEqual({
      isolation: 'repeatable read',
      readOnly: 'on',
    });
    expect(raw?.asOf).toBeInstanceOf(Date);
  });

  it('returns a summary for an inactive warehouse and nothing for an unknown one', async () => {
    const summary = await useCase.execute({ warehouseId: otherWarehouseId });
    expect(summary.warehouseId).toBe(otherWarehouseId);
    expect(summary.stockValue.onHand).toBe('90.00');
    await expect(
      repository.readSummary('missing-warehouse'),
    ).resolves.toBeNull();
  });

  it('lists low stock by available ratio, caps the page, and skips reorder zero and inactive products', async () => {
    const before = (await repository.readSummary(warehouseId))!.lowStock.count;
    const prefix = `0${runId}`;
    for (let index = 0; index < 11; index += 1) {
      await product('1', '1', {
        sku: `${prefix}-${String(index).padStart(2, '0')}`,
      });
    }
    const quiet = await product('1', '0');
    const inactive = await product('1', '5', { isActive: false });
    const inactiveBin = await prisma.location.create({
      data: { warehouseId, code: 'OFF', name: 'Off', isActive: false },
    });
    const hidden = await product('1', '4');
    await balance(hidden, inactiveBin.id, '9');
    const healthy = await product('1', '2');
    await balance(healthy, binId, '5');

    const low = (await repository.readSummary(warehouseId))!.lowStock;
    expect(low.count).toBe(before + 12);
    expect(low.items).toHaveLength(Math.min(10, low.count));
    expect(low.items.map((item) => item.sku)).not.toContain(quiet);
    expect(low.items.map((item) => item.productId)).not.toContain(inactive);
    expect(low.items.map((item) => item.productId)).not.toContain(healthy);
    const hiddenItem = low.items.find((item) => item.productId === hidden);
    if (hiddenItem) {
      expect(hiddenItem.available).toBe('0.0000');
      expect(hiddenItem.reorderPoint).toBe('4.0000');
    }
    for (let index = 1; index < low.items.length; index += 1) {
      const previous =
        Number(low.items[index - 1].available) /
        Number(low.items[index - 1].reorderPoint);
      const current =
        Number(low.items[index].available) /
        Number(low.items[index].reorderPoint);
      expect(previous).toBeLessThanOrEqual(current);
    }
  });

  it('treats reserved quantity as unavailable for low stock', async () => {
    const before = (await repository.readSummary(warehouseId))!.lowStock.count;
    const held = await product('1', '5');
    await prisma.stockBalance.create({
      data: { productId: held, locationId: binId, onHand: '6', reserved: '2' },
    });
    const above = await product('1', '5');
    await prisma.stockBalance.create({
      data: { productId: above, locationId: binId, onHand: '6', reserved: '0' },
    });
    const low = (await repository.readSummary(warehouseId))!.lowStock;
    expect(low.count).toBe(before + 1);
    expect(low.items.map((item) => item.productId)).not.toContain(above);
  });

  it('returns the latest movements in the warehouse', async () => {
    const item = await product('1', '0');
    const older = await movement(
      item,
      binId,
      new Date('2026-01-01T00:00:00.000Z'),
      '1',
    );
    const newer = await movement(
      item,
      binId,
      new Date('2026-06-01T00:00:00.000Z'),
      '2',
    );
    const outside = await movement(
      item,
      otherBinId,
      new Date('2026-07-01T00:00:00.000Z'),
      '3',
    );
    const summary = await useCase.execute({ warehouseId });
    expect(summary.recentMovements.map((row) => row.id).slice(0, 2)).toEqual([
      newer,
      older,
    ]);
    expect(summary.recentMovements.map((row) => row.id)).not.toContain(outside);
    expect(summary.recentMovements[0]).toMatchObject({
      type: 'ADJUSTMENT',
      quantityDelta: '2.0000',
      locationCode: 'A1',
      createdAt: '2026-06-01T00:00:00.000Z',
    });
    expect(summary.recentMovements[0].sku.length).toBeGreaterThan(0);
  });

  it('counts open documents and does not filter purchase orders by warehouse', async () => {
    const leftBefore = (await repository.readSummary(warehouseId))!
      .openDocuments;
    const rightBefore = (await repository.readSummary(otherWarehouseId))!
      .openDocuments;
    await prisma.purchaseOrder.create({
      data: {
        number: `PO-${runId}`,
        supplierId,
        status: 'ORDERED',
        createdByUserId: userId,
        idempotencyKey: `po-${runId}`,
      },
    });
    await prisma.purchaseOrder.create({
      data: {
        number: `PD-${runId}`,
        supplierId,
        status: 'DRAFT',
        createdByUserId: userId,
        idempotencyKey: `pd-${runId}`,
      },
    });
    await prisma.salesOrder.create({
      data: {
        number: `SO-${runId}`,
        customerId,
        warehouseId,
        status: 'CONFIRMED',
        createdByUserId: userId,
        idempotencyKey: `so-${runId}`,
      },
    });
    await prisma.salesOrder.create({
      data: {
        number: `SX-${runId}`,
        customerId,
        warehouseId: otherWarehouseId,
        status: 'SHIPPED',
        createdByUserId: userId,
        idempotencyKey: `sx-${runId}`,
      },
    });

    const left = (await repository.readSummary(warehouseId))!.openDocuments;
    const right = (await repository.readSummary(otherWarehouseId))!
      .openDocuments;
    expect(left.purchaseOrders.ORDERED ?? 0).toBe(
      (leftBefore.purchaseOrders.ORDERED ?? 0) + 1,
    );
    expect(right.purchaseOrders.ORDERED ?? 0).toBe(
      (rightBefore.purchaseOrders.ORDERED ?? 0) + 1,
    );
    expect(left.salesOrders.CONFIRMED ?? 0).toBe(
      (leftBefore.salesOrders.CONFIRMED ?? 0) + 1,
    );
    expect(right.salesOrders.CONFIRMED ?? 0).toBe(
      rightBefore.salesOrders.CONFIRMED ?? 0,
    );
  });

  async function product(
    standardCost: string,
    reorderPoint: string,
    extra?: { sku?: string; isActive?: boolean },
  ) {
    const stamp = `${runId}-${Math.random().toString(36).slice(2, 8)}`;
    const row = await prisma.product.create({
      data: {
        sku: extra?.sku ?? stamp.slice(0, 32),
        name: stamp,
        categoryId,
        unit: 'EA',
        reorderPoint,
        standardCost,
        isActive: extra?.isActive ?? true,
      },
    });
    return row.id;
  }

  async function balance(
    productId: string,
    locationId: string,
    onHand: string,
  ) {
    await prisma.stockBalance.create({
      data: { productId, locationId, onHand, reserved: '0' },
    });
  }

  async function transfer(
    status: 'DRAFT' | 'IN_TRANSIT' | 'RECEIVED',
    productId: string,
    quantity: string,
  ) {
    const row = await prisma.stockTransfer.create({
      data: {
        number: `TR-${status}-${productId}`.slice(0, 40),
        fromWarehouseId: warehouseId,
        toWarehouseId: otherWarehouseId,
        status,
        createdByUserId: userId,
        idempotencyKey: `tr-${status}-${productId}`,
        dispatchedAt:
          status === 'DRAFT' ? null : new Date('2026-05-01T00:00:00.000Z'),
        dispatchedByUserId: status === 'DRAFT' ? null : userId,
        receivedAt:
          status === 'RECEIVED' ? new Date('2026-05-02T00:00:00.000Z') : null,
        receivedByUserId: status === 'RECEIVED' ? userId : null,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            fromLocationId: binId,
            toLocationId: otherBinId,
            quantity,
          },
        },
      },
    });
    return row.id;
  }

  async function movement(
    productId: string,
    locationId: string,
    createdAt: Date,
    quantity: string,
  ) {
    const row = await prisma.stockMovement.create({
      data: {
        productId,
        locationId,
        type: 'ADJUSTMENT',
        quantityDelta: quantity,
        reasonCode: 'MISCOUNT',
        createdByUserId: userId,
        idempotencyKey: `mv-${productId}-${quantity}-${locationId}`,
        createdAt,
      },
    });
    return row.id;
  }
});
