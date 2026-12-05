import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { AllocateSalesOrderUseCase } from '../src/application/outbound/allocate-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../src/application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../src/application/outbound/create-sales-order.use-case';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { CreateTransferUseCase } from '../src/application/transfer/create-transfer.use-case';
import { DispatchTransferUseCase } from '../src/application/transfer/dispatch-transfer.use-case';
import {
  OutboundConcurrencyConflictError,
  OutboundInsufficientStockError,
} from '../src/domain/outbound/outbound.errors';
import type { StockTransfer } from '../src/domain/transfer/stock-transfer';
import {
  TransferConcurrencyConflictError,
  TransferInsufficientStockError,
  TransferInvalidTransitionError,
} from '../src/domain/transfer/transfer.errors';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaSalesOrderRepository } from '../src/infrastructure/outbound/prisma-sales-order.repository';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';
import { PrismaStockTransferRepository } from '../src/infrastructure/transfer/prisma-stock-transfer.repository';

/**
 * Proves two dispatches cannot both take the last available unit. The loser
 * blocks on the same balance row lock, reads the winner's committed on_hand,
 * and writes nothing.
 */
describe('transfer race (integration)', () => {
  const prisma = new PrismaService();
  const transfers = new PrismaStockTransferRepository(prisma);
  const createTransfer = new CreateTransferUseCase(transfers);
  const dispatchTransfer = new DispatchTransferUseCase(transfers);
  const orders = new PrismaSalesOrderRepository(prisma);
  const createSalesOrder = new CreateSalesOrderUseCase(orders);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(orders);
  const allocateSalesOrder = new AllocateSalesOrderUseCase(orders);
  const adjust = new RecordAdjustmentUseCase(
    new PrismaStockLedgerRepository(prisma),
  );
  const runId = `trr-${Date.now()}`;

  let userId = '';
  let customerId = '';
  let warehouseId = '';
  let categoryId = '';
  let seq = 0;

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@transfer-race.test`,
        passwordHash: 'unused-for-transfer-race',
        fullName: 'Transfer Race Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const customer = await prisma.customer.create({
      data: {
        code: `CUS-${runId}`.slice(0, 32),
        name: 'Transfer Race Customer',
      },
    });
    customerId = customer.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Transfer Race WH' },
    });
    warehouseId = warehouse.id;
    const category = await prisma.category.create({
      data: {
        code: `CAT-${runId}`.slice(0, 32),
        name: 'Transfer Race Category',
      },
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

  it('lets one transfer take the last unit and rejects the other', async () => {
    const source = await stocked('1.0000');
    const dest = await placeBin();
    const first = await draft('last-a', [
      line(source.productId, source.locationId, dest, '1.0000'),
    ]);
    const second = await draft('last-b', [
      line(source.productId, source.locationId, dest, '1.0000'),
    ]);

    const { winners, failures } = await raceDispatch([first.id, second.id]);

    expect(winners).toHaveLength(1);
    expect(winners[0].status).toBe('IN_TRANSIT');
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(TransferInsufficientStockError);
    await expectLoserStillDraft(loserId([first.id, second.id], winners));
    await expectBin(source.productId, source.locationId, '0.0000', '0.0000');
    expect(await transferOutCount(source.productId, source.locationId)).toBe(1);
  });

  it('lets one transfer take a fractional last unit', async () => {
    const source = await stocked('1.2500');
    const dest = await placeBin();
    const first = await draft('frac-a', [
      line(source.productId, source.locationId, dest, '1.2500'),
    ]);
    const second = await draft('frac-b', [
      line(source.productId, source.locationId, dest, '1.2500'),
    ]);

    const { winners, failures } = await raceDispatch([first.id, second.id]);

    expect(winners).toHaveLength(1);
    expect(winners[0].status).toBe('IN_TRANSIT');
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(TransferInsufficientStockError);
    await expectLoserStillDraft(loserId([first.id, second.id], winners));
    await expectBin(source.productId, source.locationId, '0.0000', '0.0000');
    expect(await transferOutCount(source.productId, source.locationId)).toBe(1);
  });

  it('lets dispatch and allocate succeed exactly once on the last unit', async () => {
    const source = await stocked('1.0000');
    const dest = await placeBin();
    const transfer = await draft('vs-so', [
      line(source.productId, source.locationId, dest, '1.0000'),
    ]);
    const order = await confirmed(source.productId, '1.0000', 'vs-so');

    const settled = await Promise.allSettled([
      dispatchTransfer.execute(transfer.id, {
        userId: userId,
        role: Role.Staff,
      }),
      allocateSalesOrder.execute(order.id, {
        userId: userId,
        role: Role.Staff,
      }),
    ]);
    const failures = settled.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : [],
    );

    expect(
      settled.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(failures).toHaveLength(1);
    const allocateWon = failures[0] instanceof TransferInsufficientStockError;
    const dispatchWon = failures[0] instanceof OutboundInsufficientStockError;
    expect(allocateWon || dispatchWon).toBe(true);

    const storedOrder = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: { stockAllocations: true },
    });
    const storedTransfer = await prisma.stockTransfer.findUniqueOrThrow({
      where: { id: transfer.id },
      include: { lines: true },
    });
    if (allocateWon) {
      expect(storedOrder.status).toBe('ALLOCATED');
      expect(storedTransfer.status).toBe('DRAFT');
      expect(
        await prisma.stockMovement.count({
          where: {
            stockTransferLineId: {
              in: storedTransfer.lines.map((row) => row.id),
            },
          },
        }),
      ).toBe(0);
      await expectBin(source.productId, source.locationId, '1.0000', '1.0000');
      return;
    }
    expect(storedTransfer.status).toBe('IN_TRANSIT');
    expect(storedOrder.status).toBe('CONFIRMED');
    expect(storedOrder.stockAllocations).toHaveLength(0);
    await expectBin(source.productId, source.locationId, '0.0000', '0.0000');
    expect(await transferOutCount(source.productId, source.locationId)).toBe(1);
  });

  it('lets exactly three of ten transfers take a three-unit stock', async () => {
    const source = await stocked('3.0000');
    const dest = await placeBin();
    const drafts = [];
    for (let index = 0; index < 10; index += 1) {
      drafts.push(
        await draft(`many-${index}`, [
          line(source.productId, source.locationId, dest, '1.0000'),
        ]),
      );
    }

    const { winners, failures } = await raceDispatch(
      drafts.map((transfer) => transfer.id),
    );

    expect(winners).toHaveLength(3);
    expect(winners.every((transfer) => transfer.status === 'IN_TRANSIT')).toBe(
      true,
    );
    expect(failures).toHaveLength(7);
    for (const failure of failures) {
      expect(failure).toBeInstanceOf(TransferInsufficientStockError);
    }
    const winnerIds = new Set(winners.map((transfer) => transfer.id));
    for (const transfer of drafts) {
      if (winnerIds.has(transfer.id)) {
        continue;
      }
      await expectLoserStillDraft(transfer.id);
    }
    await expectBin(source.productId, source.locationId, '0.0000', '0.0000');
    expect(await transferOutCount(source.productId, source.locationId)).toBe(3);
    expect(await inTransitQty(source.productId, dest)).toEqual(['3.0000']);
  });

  it('dispatches one crossed transfer and rejects the other without a deadlock', async () => {
    for (let round = 0; round < 5; round += 1) {
      const productP = await createProduct();
      const productQ = await createProduct();
      const binA = await placeBin();
      const dest = await placeBin();
      await receive(productP, binA, '1.0000');
      await receive(productQ, binA, '1.0000');
      const productThenOther = await draft(`cross-d-${round}-pq`, [
        line(productP, binA, dest, '1.0000'),
        line(productQ, binA, dest, '1.0000'),
      ]);
      const otherThenProduct = await draft(`cross-d-${round}-qp`, [
        line(productQ, binA, dest, '1.0000'),
        line(productP, binA, dest, '1.0000'),
      ]);

      const { winners, failures } = await raceDispatch([
        productThenOther.id,
        otherThenProduct.id,
      ]);

      expect(winners).toHaveLength(1);
      expect(winners[0].status).toBe('IN_TRANSIT');
      expect(await postedOutCount(winners[0])).toBe(2);
      expect(failures).toHaveLength(1);
      expectNoDeadlock(failures[0], [TransferInsufficientStockError]);
      await expectLoserStillDraft(
        loserId([productThenOther.id, otherThenProduct.id], winners),
      );
      await expectBin(productP, binA, '0.0000', '0.0000');
      await expectBin(productQ, binA, '0.0000', '0.0000');
    }
  });

  it('lets one of a crossed allocate and dispatch win without a deadlock', async () => {
    for (let round = 0; round < 5; round += 1) {
      const productP = await createProduct();
      const productQ = await createProduct();
      const binA = await placeBin();
      const binB = await placeBin();
      const dest = await placeBin();
      await receive(productP, binA, '1.0000');
      await receive(productP, binB, '1.0000');
      await receive(productQ, binA, '1.0000');
      await receive(productQ, binB, '1.0000');
      const order = await confirmedLines(
        [
          { productId: productP, orderedQty: '2.0000' },
          { productId: productQ, orderedQty: '2.0000' },
        ],
        `cross-a-${round}`,
      );
      const transfer = await draft(`cross-a-${round}-tr`, [
        line(productQ, binB, dest, '1.0000'),
        line(productP, binA, dest, '1.0000'),
      ]);

      const settled = await Promise.allSettled([
        dispatchTransfer.execute(transfer.id, {
          userId: userId,
          role: Role.Staff,
        }),
        allocateSalesOrder.execute(order.id, {
          userId: userId,
          role: Role.Staff,
        }),
      ]);
      const failures = settled.flatMap((result) =>
        result.status === 'rejected' ? [result.reason as unknown] : [],
      );

      expect(
        settled.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(failures).toHaveLength(1);
      expectNoDeadlock(failures[0], [
        TransferInsufficientStockError,
        OutboundInsufficientStockError,
      ]);

      const storedOrder = await prisma.salesOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { stockAllocations: true },
      });
      const allocateWon = failures[0] instanceof TransferInsufficientStockError;
      if (allocateWon) {
        expect(storedOrder.status).toBe('ALLOCATED');
        expect(storedOrder.stockAllocations).toHaveLength(4);
        await expectLoserStillDraft(transfer.id);
        for (const productId of [productP, productQ]) {
          for (const locationId of [binA, binB]) {
            await expectBin(productId, locationId, '1.0000', '1.0000');
          }
        }
        continue;
      }
      expect(storedOrder.status).toBe('CONFIRMED');
      expect(storedOrder.stockAllocations).toHaveLength(0);
      const storedTransfer = await prisma.stockTransfer.findUniqueOrThrow({
        where: { id: transfer.id },
      });
      expect(storedTransfer.status).toBe('IN_TRANSIT');
      expect(
        await prisma.stockMovement.count({
          where: {
            stockTransferLineId: { in: transfer.lines.map((row) => row.id) },
            type: 'TRANSFER_OUT',
          },
        }),
      ).toBe(2);
      await expectBin(productP, binA, '0.0000', '0.0000');
      await expectBin(productQ, binB, '0.0000', '0.0000');
      await expectBin(productP, binB, '1.0000', '0.0000');
      await expectBin(productQ, binA, '1.0000', '0.0000');
    }
  });

  it('dispatches the same transfer once when two calls race', async () => {
    const source = await stocked('1.0000');
    const dest = await placeBin();
    const transfer = await draft('twice', [
      line(source.productId, source.locationId, dest, '1.0000'),
    ]);

    const { winners, failures } = await raceDispatch([
      transfer.id,
      transfer.id,
    ]);

    expect(winners).toHaveLength(1);
    expect(winners[0].status).toBe('IN_TRANSIT');
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(TransferInvalidTransitionError);
    expect(await postedOutCount(winners[0])).toBe(1);
    await expectBin(source.productId, source.locationId, '0.0000', '0.0000');
  });

  it('lets one dispatch take the last available unit beside a reservation', async () => {
    const source = await stocked('2.0000');
    const dest = await placeBin();
    const held = await confirmed(source.productId, '1.0000', 'held');
    const allocated = await allocateSalesOrder.execute(held.id, {
      userId: userId,
      role: Role.Staff,
    });
    expect(allocated.status).toBe('ALLOCATED');
    const first = await draft('held-a', [
      line(source.productId, source.locationId, dest, '1.0000'),
    ]);
    const second = await draft('held-b', [
      line(source.productId, source.locationId, dest, '1.0000'),
    ]);

    const { winners, failures } = await raceDispatch([first.id, second.id]);

    expect(winners).toHaveLength(1);
    expect(winners[0].status).toBe('IN_TRANSIT');
    expect(failures).toHaveLength(1);
    expect(failures[0]).toBeInstanceOf(TransferInsufficientStockError);
    await expectLoserStillDraft(loserId([first.id, second.id], winners));
    await expectBin(source.productId, source.locationId, '1.0000', '1.0000');
    expect(await transferOutCount(source.productId, source.locationId)).toBe(1);
  });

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

  async function createProduct() {
    const key = nextKey();
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}-${key}`.slice(0, 32),
        name: `Transfer race ${key}`,
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    return product.id;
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

  async function stocked(quantity: string) {
    const productId = await createProduct();
    const locationId = await placeBin();
    await receive(productId, locationId, quantity);
    return { productId, locationId };
  }

  async function placeBin() {
    const key = nextKey();
    const location = await prisma.location.create({
      data: {
        warehouseId,
        code: `B-${key}`,
        name: `Bin ${key}`,
      },
    });
    return location.id;
  }

  function line(
    productId: string,
    fromLocationId: string,
    toLocationId: string,
    quantity: string,
  ) {
    return { productId, fromLocationId, toLocationId, quantity };
  }

  async function draft(
    key: string,
    lines: Array<{
      productId: string;
      fromLocationId: string;
      toLocationId: string;
      quantity: string;
    }>,
  ): Promise<StockTransfer> {
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: warehouseId,
      lines,
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-${key}`,
    });
    return created.transfer;
  }

  async function raceDispatch(ids: string[]) {
    const settled = await Promise.allSettled(
      ids.map((id) =>
        dispatchTransfer.execute(id, { userId: userId, role: Role.Staff }),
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

  function loserId(ids: string[], winners: StockTransfer[]) {
    const winnerIds = new Set(winners.map((transfer) => transfer.id));
    const loser = ids.find((id) => !winnerIds.has(id));
    if (!loser) {
      throw new Error('expected a losing transfer');
    }
    return loser;
  }

  async function expectLoserStillDraft(id: string) {
    const loser = await prisma.stockTransfer.findUniqueOrThrow({
      where: { id },
      include: { lines: true },
    });
    expect(loser.status).toBe('DRAFT');
    expect(
      await prisma.stockMovement.count({
        where: {
          stockTransferLineId: { in: loser.lines.map((row) => row.id) },
        },
      }),
    ).toBe(0);
  }

  async function inTransitQty(productId: string, locationId: string) {
    const rows = await prisma.$queryRaw<Array<{ quantity: Prisma.Decimal }>>`
      SELECT quantity
      FROM stock_in_transit
      WHERE product_id = ${productId}
        AND to_location_id = ${locationId}
    `;
    return rows.map((row) => row.quantity.toFixed(4));
  }

  function expectNoDeadlock(failure: unknown, allowed: Array<new () => Error>) {
    expect(allowed.some((type) => failure instanceof type)).toBe(true);
    expect(failure).not.toBeInstanceOf(TransferConcurrencyConflictError);
    expect(failure).not.toBeInstanceOf(OutboundConcurrencyConflictError);
  }

  async function postedOutCount(transfer: StockTransfer) {
    return prisma.stockMovement.count({
      where: {
        stockTransferLineId: { in: transfer.lines.map((row) => row.id) },
        type: 'TRANSFER_OUT',
      },
    });
  }

  async function transferOutCount(productId: string, locationId: string) {
    return prisma.stockMovement.count({
      where: { productId, locationId, type: 'TRANSFER_OUT' },
    });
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
