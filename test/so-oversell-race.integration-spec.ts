import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { AllocateSalesOrderUseCase } from '../src/application/outbound/allocate-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../src/application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../src/application/outbound/create-sales-order.use-case';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { OutboundInsufficientStockError } from '../src/domain/outbound/outbound.errors';
import { StockInsufficientError } from '../src/domain/stock/stock.errors';
import { PrismaSalesOrderRepository } from '../src/infrastructure/outbound/prisma-sales-order.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';

/**
 * Proves two confirmed sales orders cannot both reserve the last available
 * unit. The loser blocks on the same balance row lock, reads the winner's
 * reserved quantity, and writes nothing.
 */
describe('sales order oversell race (integration)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaSalesOrderRepository(prisma);
  const createSalesOrder = new CreateSalesOrderUseCase(repository);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(repository);
  const allocateSalesOrder = new AllocateSalesOrderUseCase(repository);
  const adjust = new RecordAdjustmentUseCase(
    new PrismaStockLedgerRepository(prisma),
  );
  const runId = `ovr-${Date.now()}`;

  let userId = '';
  let customerId = '';
  let warehouseId = '';
  let categoryId = '';
  let seq = 0;

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@oversell.test`,
        passwordHash: 'unused-for-oversell-test',
        fullName: 'Oversell Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const customer = await prisma.customer.create({
      data: { code: `CUS-${runId}`.slice(0, 32), name: 'Oversell Customer' },
    });
    customerId = customer.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Oversell WH' },
    });
    warehouseId = warehouse.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Oversell Category' },
    });
    categoryId = category.id;
  });

  afterAll(async () => {
    await prisma.stockAllocation.deleteMany({
      where: { createdByUserId: userId, stockMovement: { is: null } },
    });
    await prisma.salesOrderLine.deleteMany({
      where: { salesOrder: { createdByUserId: userId } },
    });
    await prisma.salesOrder.deleteMany({ where: { createdByUserId: userId } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.$disconnect();
  });

  it('lets one order take the last unit and rejects the other', async () => {
    const bin = await stocked('1.0000', 'A-01');
    const first = await confirmed(bin.productId, '1.0000', 'last-a');
    const second = await confirmed(bin.productId, '1.0000', 'last-b');

    const { winners, failures } = await raceAllocate([first.id, second.id]);

    expect(winners).toHaveLength(1);
    expect(winners[0].status).toBe('ALLOCATED');
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(OutboundInsufficientStockError);

    const loserId = [first.id, second.id].find((id) => id !== winners[0].id);
    const loser = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: loserId },
      include: { stockAllocations: true },
    });
    expect(loser.status).toBe('CONFIRMED');
    expect(loser.stockAllocations).toHaveLength(0);
    await expectBin(bin.productId, bin.locationId, '1.0000', '1.0000');
    expect(
      await prisma.stockMovement.count({
        where: { productId: bin.productId, locationId: bin.locationId },
      }),
    ).toBe(1);
  });

  it('lets exactly five of twenty orders reserve a five-unit stock', async () => {
    const firstBin = await stocked('3.0000', 'C-01');
    const secondBin = await stocked('2.0000', 'C-02', firstBin.productId);
    const orders = [];
    for (let index = 0; index < 20; index += 1) {
      orders.push(
        await confirmed(firstBin.productId, '1.0000', `many-${index}`),
      );
    }

    const { winners, failures } = await raceAllocate(
      orders.map((order) => order.id),
    );

    expect(winners).toHaveLength(5);
    expect(winners.every((order) => order.status === 'ALLOCATED')).toBe(true);
    expect(failures).toHaveLength(15);
    for (const failure of failures) {
      expect(failure).toBeInstanceOf(OutboundInsufficientStockError);
    }

    const winnerIds = new Set(winners.map((order) => order.id));
    for (const order of orders) {
      if (winnerIds.has(order.id)) {
        continue;
      }
      const stored = await prisma.salesOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { stockAllocations: true },
      });
      expect(stored.status).toBe('CONFIRMED');
      expect(stored.stockAllocations).toHaveLength(0);
    }
    await expectBin(
      firstBin.productId,
      firstBin.locationId,
      '3.0000',
      '3.0000',
    );
    await expectBin(
      secondBin.productId,
      secondBin.locationId,
      '2.0000',
      '2.0000',
    );
  });

  it('allocates one crossed order and rejects the other without a deadlock', async () => {
    for (let round = 0; round < 5; round += 1) {
      const productP = await createProduct();
      const productQ = await createProduct();
      const binA = await placeBin(`X${round}A`);
      const binB = await placeBin(`X${round}B`);
      await receive(productP, binA, '1.0000');
      await receive(productP, binB, '1.0000');
      await receive(productQ, binA, '1.0000');
      await receive(productQ, binB, '1.0000');
      const productThenOther = await confirmedLines(
        [
          { productId: productP, orderedQty: '2.0000' },
          { productId: productQ, orderedQty: '2.0000' },
        ],
        `cross-${round}-pq`,
      );
      const otherThenProduct = await confirmedLines(
        [
          { productId: productQ, orderedQty: '2.0000' },
          { productId: productP, orderedQty: '2.0000' },
        ],
        `cross-${round}-qp`,
      );

      const { winners, failures } = await raceAllocate([
        productThenOther.id,
        otherThenProduct.id,
      ]);

      expect(winners).toHaveLength(1);
      expect(winners[0].allocations).toHaveLength(4);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toBeInstanceOf(OutboundInsufficientStockError);
      for (const productId of [productP, productQ]) {
        for (const locationId of [binA, binB]) {
          await expectBin(productId, locationId, '1.0000', '1.0000');
        }
      }
    }
  });

  it('lets allocate and a negative adjustment succeed exactly once', async () => {
    const bin = await stocked('5.0000', 'D-01');
    const order = await confirmed(bin.productId, '3.0000', 'adjust-race');
    const settled = await Promise.allSettled([
      allocateSalesOrder.execute(order.id, {
        userId: userId,
        role: Role.Staff,
      }),
      adjust.execute({
        productId: bin.productId,
        locationId: bin.locationId,
        quantityDelta: '-3',
        reasonCode: 'LOST',
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-lost-race`,
      }),
    ]);
    const failures = settled.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : [],
    );

    expect(
      settled.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(failures).toHaveLength(1);
    const allocateWon = failures[0] instanceof StockInsufficientError;
    const adjustmentWon = failures[0] instanceof OutboundInsufficientStockError;
    expect(allocateWon || adjustmentWon).toBe(true);

    const stored = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: { stockAllocations: true },
    });
    if (allocateWon) {
      expect(stored.status).toBe('ALLOCATED');
      await expectBin(bin.productId, bin.locationId, '5.0000', '3.0000');
    } else {
      expect(stored.status).toBe('CONFIRMED');
      expect(stored.stockAllocations).toHaveLength(0);
      await expectBin(bin.productId, bin.locationId, '2.0000', '0.0000');
    }
    expect(
      await prisma.stockMovement.count({
        where: {
          productId: bin.productId,
          locationId: bin.locationId,
          reasonCode: 'LOST',
        },
      }),
    ).toBe(allocateWon ? 0 : 1);
  });

  it('lets one order take a fractional last unit', async () => {
    const bin = await stocked('1.2500', 'E-01');
    const first = await confirmed(bin.productId, '1.2500', 'frac-a');
    const second = await confirmed(bin.productId, '1.2500', 'frac-b');

    const { winners, failures } = await raceAllocate([first.id, second.id]);

    expect(winners).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(OutboundInsufficientStockError);
    await expectBin(bin.productId, bin.locationId, '1.2500', '1.2500');
  });

  async function stocked(quantity: string, code: string, productId?: string) {
    const key = nextKey();
    const product =
      productId ??
      (
        await prisma.product.create({
          data: {
            sku: `SKU-${runId}-${key}`.slice(0, 32),
            name: `Oversell ${key}`,
            categoryId,
            unit: 'EA',
            reorderPoint: new Prisma.Decimal('1'),
          },
        })
      ).id;
    const location = await prisma.location.create({
      data: { warehouseId, code, name: `Bin ${code}` },
    });
    await adjust.execute({
      productId: product,
      locationId: location.id,
      quantityDelta: quantity,
      reasonCode: 'FOUND',
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-recv-${key}`,
    });
    return { productId: product, locationId: location.id };
  }

  async function createProduct() {
    const key = nextKey();
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}-${key}`.slice(0, 32),
        name: `Oversell ${key}`,
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    return product.id;
  }

  async function placeBin(code: string) {
    const location = await prisma.location.create({
      data: { warehouseId, code, name: `Bin ${code}` },
    });
    return location.id;
  }

  async function receive(
    productId: string,
    locationId: string,
    quantity: string,
  ) {
    const key = nextKey();
    await adjust.execute({
      productId,
      locationId,
      quantityDelta: quantity,
      reasonCode: 'FOUND',
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-recv-${key}`,
    });
  }

  async function confirmed(productId: string, orderedQty: string, key: string) {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-${key}`,
    });
    return confirmSalesOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
  }

  async function confirmedLines(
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

  async function raceAllocate(ids: string[]) {
    const settled = await Promise.allSettled(
      ids.map((id) =>
        allocateSalesOrder.execute(id, { userId: userId, role: Role.Staff }),
      ),
    );
    return {
      winners: settled.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      ),
      failures: settled.flatMap((result) =>
        result.status === 'rejected' ? [result.reason as unknown] : [],
      ),
    };
  }

  async function expectBin(
    productId: string,
    locationId: string,
    onHand: string,
    reserved: string,
  ) {
    const balance = await prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: { productId, locationId } },
    });
    expect(balance.onHand.toFixed(4)).toBe(onHand);
    expect(balance.reserved.toFixed(4)).toBe(reserved);
    expect(balance.reserved.lte(balance.onHand)).toBe(true);
    const active = await prisma.stockAllocation.aggregate({
      where: { productId, locationId, status: 'ACTIVE' },
      _sum: { quantity: true },
    });
    expect(active._sum.quantity?.toFixed(4) ?? '0.0000').toBe(reserved);
    const movements = await prisma.stockMovement.findMany({
      where: { productId, locationId },
    });
    const ledger = movements.reduce(
      (sum, movement) => sum.add(movement.quantityDelta),
      new Prisma.Decimal(0),
    );
    expect(ledger.toFixed(4)).toBe(onHand);
  }

  function nextKey() {
    seq += 1;
    return String(seq);
  }
});
