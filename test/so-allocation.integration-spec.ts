import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { AllocateSalesOrderUseCase } from '../src/application/outbound/allocate-sales-order.use-case';
import { CancelSalesOrderUseCase } from '../src/application/outbound/cancel-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../src/application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../src/application/outbound/create-sales-order.use-case';
import { GetPickListUseCase } from '../src/application/outbound/get-pick-list.use-case';
import {
  OutboundInsufficientStockError,
  OutboundInvalidTransitionError,
  ProductInactiveError,
  SalesOrderNotFoundError,
} from '../src/domain/outbound/outbound.errors';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { StockInsufficientError } from '../src/domain/stock/stock.errors';
import { PrismaSalesOrderRepository } from '../src/infrastructure/outbound/prisma-sales-order.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';

describe('sales order allocation (integration)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaSalesOrderRepository(prisma);
  const createSalesOrder = new CreateSalesOrderUseCase(repository);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(repository);
  const allocateSalesOrder = new AllocateSalesOrderUseCase(repository);
  const cancelSalesOrder = new CancelSalesOrderUseCase(repository);
  const getPickList = new GetPickListUseCase(repository);
  const runId = `alloc-${Date.now()}`;

  let userId = '';
  let customerId = '';
  let warehouseId = '';
  let otherWarehouseId = '';
  let categoryId = '';
  let productA = '';
  let productB = '';
  let productEmpty = '';
  let locA01 = '';
  let locA02 = '';
  let locInactive = '';
  let locFull = '';
  let locOther = '';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@allocation.test`,
        passwordHash: 'unused-for-allocation-test',
        fullName: 'Allocation Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const customer = await prisma.customer.create({
      data: { code: `CUS-${runId}`.slice(0, 32), name: 'Allocation Customer' },
    });
    customerId = customer.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Allocation WH' },
    });
    warehouseId = warehouse.id;
    const other = await prisma.warehouse.create({
      data: { code: `WH2-${runId}`.slice(0, 32), name: 'Other WH' },
    });
    otherWarehouseId = other.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Allocation Category' },
    });
    categoryId = category.id;
    productA = await createProduct('a', 'Widget A');
    productB = await createProduct('b', 'Widget B');
    productEmpty = await createProduct('e', 'Widget Empty');

    locA02 = await createLocation(warehouseId, 'A-02', 'Bin A-02');
    locA01 = await createLocation(warehouseId, 'A-01', 'Bin A-01');
    locInactive = await createLocation(warehouseId, 'Z-OFF', 'Inactive', false);
    locFull = await createLocation(warehouseId, 'F-01', 'Full');
    locOther = await createLocation(otherWarehouseId, 'A-01', 'Other bin');
  });

  beforeEach(async () => {
    await prisma.stockAllocation.deleteMany({
      where: { createdByUserId: userId },
    });
    await setBalance(productA, locA01, '5.0000', '0.0000');
    await setBalance(productA, locA02, '5.0000', '0.0000');
    await setBalance(productA, locInactive, '100.0000', '0.0000');
    await setBalance(productA, locFull, '5.0000', '5.0000');
    await setBalance(productA, locOther, '100.0000', '0.0000');
    await setBalance(productB, locA01, '4.0000', '0.0000');
    await prisma.stockBalance.deleteMany({
      where: { productId: productEmpty },
    });
  });

  afterAll(async () => {
    await prisma.stockAllocation.deleteMany({
      where: { createdByUserId: userId },
    });
    await prisma.salesOrderLine.deleteMany({
      where: { salesOrder: { createdByUserId: userId } },
    });
    await prisma.salesOrder.deleteMany({ where: { createdByUserId: userId } });
    await prisma.stockBalance.deleteMany({
      where: { productId: { in: [productA, productB, productEmpty] } },
    });
    const movements = await prisma.stockMovement.count({
      where: { createdByUserId: userId },
    });
    if (movements === 0) {
      await prisma.location.deleteMany({
        where: {
          id: { in: [locA01, locA02, locInactive, locFull, locOther] },
        },
      });
      await prisma.product.deleteMany({
        where: { id: { in: [productA, productB, productEmpty] } },
      });
      await prisma.category.deleteMany({ where: { id: categoryId } });
      await prisma.warehouse.deleteMany({
        where: { id: { in: [warehouseId, otherWarehouseId] } },
      });
      const auditRows = await prisma.auditLog.count({
        where: { actorUserId: userId },
      });
      if (auditRows === 0) {
        await prisma.user.deleteMany({ where: { id: userId } });
      }
    }
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.$disconnect();
  });

  it('allocates one bin and leaves on-hand unchanged', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '2.0000' }],
      'one-bin',
    );

    const allocated = await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(allocated.status).toBe('ALLOCATED');
    expect(allocated.allocations).toEqual([
      expect.objectContaining({
        lineNumber: 1,
        productId: productA,
        locationId: locA01,
        locationCode: 'A-01',
        quantity: '2.0000',
        status: 'ACTIVE',
      }),
    ]);
    const balance = await readBalance(productA, locA01);
    expect(balance.onHand).toBe('5.0000');
    expect(balance.reserved).toBe('2.0000');
    await expectProjection(productA, locA01);
  });

  it('splits a line by location code when the location id sorts the other way', async () => {
    expect(locA02 < locA01).toBe(true);
    await setBalance(productA, locA01, '3.0000', '0.0000');
    await setBalance(productA, locA02, '5.0000', '0.0000');
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '6.0000' }],
      'two-bins',
    );

    const allocated = await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(allocated.allocations.map((row) => row.locationCode)).toEqual([
      'A-01',
      'A-02',
    ]);
    expect(allocated.allocations.map((row) => row.quantity)).toEqual([
      '3.0000',
      '3.0000',
    ]);
    expect((await readBalance(productA, locA01)).reserved).toBe('3.0000');
    expect((await readBalance(productA, locA02)).reserved).toBe('3.0000');
    await expectProjection(productA, locA01);
    await expectProjection(productA, locA02);
  });

  it('allocates every line', async () => {
    const order = await confirmedOrder(
      [
        { productId: productA, orderedQty: '2.0000' },
        { productId: productB, orderedQty: '1.0000' },
      ],
      'two-lines',
    );

    const allocated = await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(allocated.allocations).toEqual([
      expect.objectContaining({
        lineNumber: 1,
        productId: productA,
        quantity: '2.0000',
      }),
      expect.objectContaining({
        lineNumber: 2,
        productId: productB,
        locationId: locA01,
        quantity: '1.0000',
      }),
    ]);
    await expectProjection(productA, locA01);
    await expectProjection(productB, locA01);
  });

  it('rejects the whole order when a later line is short', async () => {
    const order = await confirmedOrder(
      [
        { productId: productA, orderedQty: '2.0000' },
        { productId: productB, orderedQty: '10.0000' },
      ],
      'short',
    );

    await expect(
      allocateSalesOrder.execute(order.id, {
        userId: userId,
        role: Role.Staff,
      }),
    ).rejects.toBeInstanceOf(OutboundInsufficientStockError);
    expect(
      await prisma.stockAllocation.count({ where: { salesOrderId: order.id } }),
    ).toBe(0);
    expect((await readBalance(productA, locA01)).reserved).toBe('0.0000');
    expect((await readBalance(productB, locA01)).reserved).toBe('0.0000');
    expect(
      (await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } }))
        .status,
    ).toBe('CONFIRMED');
    await expectProjection(productA, locA01);
    await expectProjection(productB, locA01);
  });

  it('does not allocate another warehouse, an inactive bin, or a bin with nothing available', async () => {
    await setBalance(productA, locA01, '2.0000', '0.0000');
    await setBalance(productA, locA02, '0.0000', '0.0000');
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '2.0000' }],
      'skip-bins',
    );

    const allocated = await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(allocated.allocations).toEqual([
      expect.objectContaining({ locationId: locA01, quantity: '2.0000' }),
    ]);
    expect((await readBalance(productA, locOther)).reserved).toBe('0.0000');
    expect((await readBalance(productA, locInactive)).reserved).toBe('0.0000');
    expect((await readBalance(productA, locFull)).reserved).toBe('5.0000');
    expect((await readBalance(productA, locFull)).onHand).toBe('5.0000');
  });

  it('rejects a product that has no balance row and does not create one', async () => {
    const order = await confirmedOrder(
      [{ productId: productEmpty, orderedQty: '1.0000' }],
      'no-balance',
    );

    await expect(
      allocateSalesOrder.execute(order.id, {
        userId: userId,
        role: Role.Staff,
      }),
    ).rejects.toBeInstanceOf(OutboundInsufficientStockError);
    expect(
      await prisma.stockBalance.findUnique({
        where: {
          productId_locationId: { productId: productEmpty, locationId: locA01 },
        },
      }),
    ).toBeNull();
  });

  it('returns null when allocate is repeated', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '1.0000' }],
      'repeat',
    );
    await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    await expect(
      repository.allocateIfConfirmed(order.id, {
        userId: userId,
        role: Role.Staff,
      }),
    ).resolves.toBeNull();
    await expect(
      allocateSalesOrder.execute(order.id, {
        userId: userId,
        role: Role.Staff,
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidTransitionError);
  });

  it('rejects allocate when a line product was deactivated', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '1.0000' }],
      'inactive-product',
    );
    await prisma.product.update({
      where: { id: productA },
      data: { isActive: false },
    });

    try {
      await expect(
        allocateSalesOrder.execute(order.id, {
          userId: userId,
          role: Role.Staff,
        }),
      ).rejects.toBeInstanceOf(ProductInactiveError);
      expect(
        (await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } }))
          .status,
      ).toBe('CONFIRMED');
      expect(
        await prisma.stockAllocation.count({
          where: { salesOrderId: order.id },
        }),
      ).toBe(0);
    } finally {
      await prisma.product.update({
        where: { id: productA },
        data: { isActive: true },
      });
    }
  });

  it('lists active allocations by location code then line number', async () => {
    await setBalance(productA, locA01, '0.0000', '0.0000');
    const order = await confirmedOrder(
      [
        { productId: productA, orderedQty: '2.0000' },
        { productId: productB, orderedQty: '1.0000' },
      ],
      'pick-list',
    );
    await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    const pickList = await getPickList.execute(order.id);

    expect(pickList.status).toBe('ALLOCATED');
    expect(pickList.items.map((item) => item.locationCode)).toEqual([
      'A-01',
      'A-02',
    ]);
    expect(pickList.items[0].lineNumber).toBe(2);
    expect(pickList.items[0].sku.length).toBeGreaterThan(0);
    expect(pickList.items[1].lineNumber).toBe(1);
  });

  it('returns an empty pick list before allocation and 404 for an unknown id', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '1.0000' }],
      'pick-empty',
    );

    await expect(getPickList.execute(order.id)).resolves.toEqual({
      salesOrderId: order.id,
      status: 'CONFIRMED',
      items: [],
    });
    await expect(getPickList.execute('missing-so')).rejects.toBeInstanceOf(
      SalesOrderNotFoundError,
    );
  });

  it('releases every allocation on cancel and writes no movement', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '2.0000' }],
      'release',
    );
    await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });
    const movements = await prisma.stockMovement.count({
      where: { productId: productA },
    });

    const cancelled = await cancelSalesOrder.execute(order.id, {
      userId,
      role: Role.Staff,
    });

    expect(cancelled.status).toBe('CANCELLED');
    const rows = await prisma.stockAllocation.findMany({
      where: { salesOrderId: order.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('RELEASED');
    expect(rows[0].closedAt).not.toBeNull();
    const balance = await readBalance(productA, locA01);
    expect(balance.onHand).toBe('5.0000');
    expect(balance.reserved).toBe('0.0000');
    expect(
      await prisma.stockMovement.count({ where: { productId: productA } }),
    ).toBe(movements);
    await expectProjection(productA, locA01);
  });

  it('releases a picked order the same way', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '2.0000' }],
      'release-picked',
    );
    await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });
    await prisma.salesOrder.update({
      where: { id: order.id },
      data: { status: 'PICKED' },
    });

    const cancelled = await cancelSalesOrder.execute(order.id, {
      userId,
      role: Role.Staff,
    });

    expect(cancelled.status).toBe('CANCELLED');
    const balance = await readBalance(productA, locA01);
    expect(balance.reserved).toBe('0.0000');
    expect(balance.onHand).toBe('5.0000');
    const rows = await prisma.stockAllocation.findMany({
      where: { salesOrderId: order.id },
    });
    expect(rows[0].status).toBe('RELEASED');
    await expectProjection(productA, locA01);
  });

  it('rejects an adjustment that would drop on-hand below reserved', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '3.0000' }],
      'adjust-reserved',
    );
    await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });
    const adjust = new RecordAdjustmentUseCase(
      new PrismaStockLedgerRepository(prisma),
    );
    const movements = await prisma.stockMovement.count({
      where: { productId: productA, locationId: locA01 },
    });

    await expect(
      adjust.execute({
        productId: productA,
        locationId: locA01,
        quantityDelta: '-3.0000',
        reasonCode: 'LOST',
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-cut-reserved`,
      }),
    ).rejects.toBeInstanceOf(StockInsufficientError);
    expect(
      await prisma.stockMovement.count({
        where: { productId: productA, locationId: locA01 },
      }),
    ).toBe(movements);
    expect(await readBalance(productA, locA01)).toEqual({
      onHand: '5.0000',
      reserved: '3.0000',
    });

    await adjust.execute({
      productId: productA,
      locationId: locA01,
      quantityDelta: '-2.0000',
      reasonCode: 'LOST',
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-down-to-reserved`,
    });
    expect((await readBalance(productA, locA01)).onHand).toBe('3.0000');
    await expectProjection(productA, locA01);
  });

  it('returns an empty pick list after cancel', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '1.0000' }],
      'pick-cancelled',
    );
    await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });
    await cancelSalesOrder.execute(order.id, { userId, role: Role.Staff });

    await expect(getPickList.execute(order.id)).resolves.toEqual({
      salesOrderId: order.id,
      status: 'CANCELLED',
      items: [],
    });
  });

  it('allows a positive adjustment while stock is reserved', async () => {
    const order = await confirmedOrder(
      [{ productId: productA, orderedQty: '3.0000' }],
      'adjust-up',
    );
    await allocateSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });
    const adjust = new RecordAdjustmentUseCase(
      new PrismaStockLedgerRepository(prisma),
    );

    await adjust.execute({
      productId: productA,
      locationId: locA01,
      quantityDelta: '1.0000',
      reasonCode: 'FOUND',
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-add-while-reserved`,
    });

    expect(await readBalance(productA, locA01)).toEqual({
      onHand: '6.0000',
      reserved: '3.0000',
    });
    await expectProjection(productA, locA01);
  });

  it('rejects allocate from a draft', async () => {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId: productA, orderedQty: '1.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-draft`,
    });

    await expect(
      allocateSalesOrder.execute(created.order.id, {
        userId: userId,
        role: Role.Staff,
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidTransitionError);
  });

  async function createProduct(suffix: string, name: string): Promise<string> {
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}${suffix}`.slice(0, 32),
        name,
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    return product.id;
  }

  async function createLocation(
    warehouse: string,
    code: string,
    name: string,
    isActive = true,
  ): Promise<string> {
    const location = await prisma.location.create({
      data: { warehouseId: warehouse, code, name, isActive },
    });
    return location.id;
  }

  async function setBalance(
    productId: string,
    locationId: string,
    onHand: string,
    reserved: string,
  ): Promise<void> {
    await prisma.stockBalance.upsert({
      where: { productId_locationId: { productId, locationId } },
      create: {
        productId,
        locationId,
        onHand: new Prisma.Decimal(onHand),
        reserved: new Prisma.Decimal(reserved),
      },
      update: {
        onHand: new Prisma.Decimal(onHand),
        reserved: new Prisma.Decimal(reserved),
      },
    });
  }

  async function readBalance(
    productId: string,
    locationId: string,
  ): Promise<{ onHand: string; reserved: string }> {
    const row = await prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: { productId, locationId } },
    });
    return { onHand: row.onHand.toFixed(4), reserved: row.reserved.toFixed(4) };
  }

  async function confirmedOrder(
    lines: Array<{ productId: string; orderedQty: string }>,
    key: string,
  ) {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines,
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-${key}`,
    });
    return confirmSalesOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
  }

  async function expectProjection(
    productId: string,
    locationId: string,
  ): Promise<void> {
    const balance = await prisma.stockBalance.findUnique({
      where: { productId_locationId: { productId, locationId } },
    });
    const sum = await prisma.stockAllocation.aggregate({
      where: { productId, locationId, status: 'ACTIVE' },
      _sum: { quantity: true },
    });
    expect(balance?.reserved.toFixed(4) ?? '0.0000').toBe(
      sum._sum.quantity?.toFixed(4) ?? '0.0000',
    );
  }
});
