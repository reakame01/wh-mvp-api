import { Prisma, PrismaClient } from '@prisma/client';
import type { AuditActor } from '../src/application/audit/audit-entry';
import { AUDITED_WRITES } from '../src/application/audit/audited-writes';
import { AllocateSalesOrderUseCase } from '../src/application/outbound/allocate-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../src/application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../src/application/outbound/create-sales-order.use-case';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { ReverseAdjustmentUseCase } from '../src/application/stock/reverse-adjustment.use-case';
import { CreateTransferUseCase } from '../src/application/transfer/create-transfer.use-case';
import { DispatchTransferUseCase } from '../src/application/transfer/dispatch-transfer.use-case';
import { Role } from '../src/domain/auth/role';
import { OutboundInsufficientStockError } from '../src/domain/outbound/outbound.errors';
import {
  StockAdjustmentAlreadyReversedError,
  StockIdempotencyMismatchError,
  StockInsufficientError,
} from '../src/domain/stock/stock.errors';
import { TransferInsufficientStockError } from '../src/domain/transfer/transfer.errors';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaSalesOrderRepository } from '../src/infrastructure/outbound/prisma-sales-order.repository';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';
import { PrismaStockTransferRepository } from '../src/infrastructure/transfer/prisma-stock-transfer.repository';

/**
 * Holds the bin's balance row until both writers are waiting on it, then
 * lets them run. A green result therefore means the transactions overlapped,
 * not that one finished before the other started.
 */
describe('adjustment race (integration)', () => {
  const ROUNDS = 5;
  const prisma = new PrismaService();
  const probe = new PrismaClient();
  const orders = new PrismaSalesOrderRepository(prisma);
  const createSalesOrder = new CreateSalesOrderUseCase(orders);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(orders);
  const allocateSalesOrder = new AllocateSalesOrderUseCase(orders);
  const transfers = new PrismaStockTransferRepository(prisma);
  const createTransfer = new CreateTransferUseCase(transfers);
  const dispatchTransfer = new DispatchTransferUseCase(transfers);
  const ledger = new PrismaStockLedgerRepository(prisma);
  const adjust = new RecordAdjustmentUseCase(ledger);
  const reverse = new ReverseAdjustmentUseCase(ledger);
  const runId = `adr-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Staff };

  let customerId = '';
  let warehouseId = '';
  let categoryId = '';
  let seq = 0;

  beforeAll(async () => {
    await prisma.$connect();
    await probe.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@adjustment-race.test`,
        passwordHash: 'unused-for-adjustment-race',
        fullName: 'Adjustment Race Tester',
        role: 'Staff',
        isActive: true,
      },
    });
    actor.userId = user.id;
    const customer = await prisma.customer.create({
      data: {
        code: `CUS-${runId}`.slice(0, 32),
        name: 'Adjustment Race Customer',
      },
    });
    customerId = customer.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Adjustment Race WH' },
    });
    warehouseId = warehouse.id;
    const category = await prisma.category.create({
      data: {
        code: `CAT-${runId}`.slice(0, 32),
        name: 'Adjustment Race Category',
      },
    });
    categoryId = category.id;
  });

  afterAll(async () => {
    await prisma.stockAllocation.deleteMany({
      where: { createdByUserId: actor.userId, stockMovement: { is: null } },
    });
    await prisma.salesOrderLine.deleteMany({
      where: { salesOrder: { createdByUserId: actor.userId } },
    });
    await prisma.salesOrder.deleteMany({
      where: { createdByUserId: actor.userId },
    });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await probe.$disconnect();
    await prisma.$disconnect();
  });

  it('lets a count and an allocate succeed exactly once on the same bin', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('5.0000');
      const before = await movementIds(bin.productId, bin.locationId);
      const order = await confirmed(
        bin.productId,
        '3.0000',
        `vs-alloc-${round}`,
      );

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        () =>
          adjust.execute({
            productId: bin.productId,
            locationId: bin.locationId,
            countedQuantity: '1.0000',
            reasonCode: 'MISCOUNT',
            actor,
            idempotencyKey: key(`count-alloc-${round}`),
          }),
        () => allocateSalesOrder.execute(order.id, actor),
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      assertSettledClean(raced.left);
      assertSettledClean(raced.right);
      const countLost = raced.left.status === 'rejected';
      const allocateLost = raced.right.status === 'rejected';
      expect(countLost).not.toBe(allocateLost);

      const stored = await prisma.salesOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { stockAllocations: true },
      });
      if (raced.left.status === 'rejected') {
        expect(raced.left.reason).toBeInstanceOf(StockInsufficientError);
        expect(stored.status).toBe('ALLOCATED');
        expect(stored.stockAllocations).toHaveLength(1);
        await expectBin(bin.productId, bin.locationId, '5.0000', '3.0000');
      } else if (raced.right.status === 'rejected') {
        expect(raced.right.reason).toBeInstanceOf(
          OutboundInsufficientStockError,
        );
        expect(stored.status).toBe('CONFIRMED');
        expect(stored.stockAllocations).toHaveLength(0);
        await expectBin(bin.productId, bin.locationId, '1.0000', '0.0000');
        const counted = await prisma.stockMovement.findMany({
          where: {
            productId: bin.productId,
            locationId: bin.locationId,
            countedQuantity: { not: null },
          },
        });
        expect(counted).toHaveLength(1);
        expect(counted[0]?.quantityDelta.toFixed(4)).toBe('-4.0000');
      }
      await expectNewMovementsAudited(before, bin.productId, bin.locationId);
    }
  });

  it('lets a count to 1 finish at on-hand 1 when it races a dispatch of 3', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const source = await stocked('5.0000');
      const destinationId = await placeBin();
      const before = await movementIds(source.productId, source.locationId);
      const transfer = await draft(`vs-dispatch-${round}`, [
        {
          productId: source.productId,
          fromLocationId: source.locationId,
          toLocationId: destinationId,
          quantity: '3.0000',
        },
      ]);

      const raced = await raceWhileLocked(
        source.productId,
        source.locationId,
        () =>
          adjust.execute({
            productId: source.productId,
            locationId: source.locationId,
            countedQuantity: '1.0000',
            reasonCode: 'MISCOUNT',
            actor,
            idempotencyKey: key(`count-dispatch-${round}`),
          }),
        () => dispatchTransfer.execute(transfer.id, actor),
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      assertSettledClean(raced.left);
      assertSettledClean(raced.right);
      expect(raced.left.status).toBe('fulfilled');

      const stored = await prisma.stockTransfer.findUniqueOrThrow({
        where: { id: transfer.id },
        include: { lines: true },
      });
      const counted = await prisma.stockMovement.findMany({
        where: {
          productId: source.productId,
          locationId: source.locationId,
          countedQuantity: { not: null },
        },
      });
      expect(counted).toHaveLength(1);
      const delta = counted[0]?.quantityDelta.toFixed(4);
      if (delta === '-1.0000') {
        expect(raced.right.status).toBe('fulfilled');
        expect(stored.status).toBe('IN_TRANSIT');
      } else if (delta === '-4.0000') {
        expect(raced.right.status).toBe('rejected');
        if (raced.right.status === 'rejected') {
          expect(raced.right.reason).toBeInstanceOf(
            TransferInsufficientStockError,
          );
        }
        expect(stored.status).toBe('DRAFT');
        expect(
          await prisma.stockMovement.count({
            where: {
              stockTransferLineId: { in: stored.lines.map((line) => line.id) },
            },
          }),
        ).toBe(0);
      } else {
        throw new Error(`unexpected count delta ${delta ?? 'missing'}`);
      }

      await expectBin(source.productId, source.locationId, '1.0000', '0.0000');
      await expectNewMovementsAudited(
        before,
        source.productId,
        source.locationId,
      );
    }
  });

  it('lets two counts both post and leaves the bin at the later count', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('10.0000');
      const before = await movementIds(bin.productId, bin.locationId);

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        () =>
          countTo(bin.productId, bin.locationId, '7.0000', `count-a-${round}`),
        () =>
          countTo(bin.productId, bin.locationId, '3.0000', `count-b-${round}`),
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      assertSettledClean(raced.left);
      assertSettledClean(raced.right);
      expect(raced.left.status).toBe('fulfilled');
      expect(raced.right.status).toBe('fulfilled');
      if (raced.left.status === 'fulfilled') {
        expect(raced.left.value.replayed).toBe(false);
      }
      if (raced.right.status === 'fulfilled') {
        expect(raced.right.value.replayed).toBe(false);
      }

      const counted = await prisma.stockMovement.findMany({
        where: {
          productId: bin.productId,
          locationId: bin.locationId,
          countedQuantity: { not: null },
        },
      });
      expect(counted).toHaveLength(2);
      const opening = new Prisma.Decimal('10.0000');
      const first = counted.find((movement) =>
        movement.quantityDelta.equals(
          new Prisma.Decimal(movement.countedQuantity ?? 0).sub(opening),
        ),
      );
      expect(first).toBeDefined();
      const second = counted.find((movement) => movement.id !== first?.id);
      expect(second).toBeDefined();
      expect(
        second?.quantityDelta.equals(
          new Prisma.Decimal(second.countedQuantity ?? 0).sub(
            first?.countedQuantity ?? 0,
          ),
        ),
      ).toBe(true);
      await expectBin(
        bin.productId,
        bin.locationId,
        new Prisma.Decimal(second?.countedQuantity ?? 0).toFixed(4),
        '0.0000',
      );
      await expectNewMovementsAudited(before, bin.productId, bin.locationId);
    }
  });

  it('lets one reversal of a movement win when two run together', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('2.0000');
      const original = await openingMovement(bin.productId, bin.locationId);
      const before = await movementIds(bin.productId, bin.locationId);

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        () => undo(original.id, `rev-a-${round}`),
        () => undo(original.id, `rev-b-${round}`),
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      assertSettledClean(raced.left);
      assertSettledClean(raced.right);
      const leftLost = raced.left.status === 'rejected';
      const rightLost = raced.right.status === 'rejected';
      expect(leftLost).not.toBe(rightLost);
      const loser = leftLost ? raced.left : raced.right;
      if (loser.status === 'rejected') {
        expect(loser.reason).toBeInstanceOf(
          StockAdjustmentAlreadyReversedError,
        );
      }
      expect(
        await prisma.stockMovement.count({
          where: { reversesMovementId: original.id },
        }),
      ).toBe(1);
      await expectBin(bin.productId, bin.locationId, '0.0000', '0.0000');
      await expectNewMovementsAudited(before, bin.productId, bin.locationId);
    }
  });

  it('lets a reversal and an allocate succeed exactly once on the last unit', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('1.0000');
      const original = await openingMovement(bin.productId, bin.locationId);
      const before = await movementIds(bin.productId, bin.locationId);
      const order = await confirmed(bin.productId, '1.0000', `vs-rev-${round}`);

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        () => undo(original.id, `rev-alloc-${round}`),
        () => allocateSalesOrder.execute(order.id, actor),
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      assertSettledClean(raced.left);
      assertSettledClean(raced.right);
      const reverseLost = raced.left.status === 'rejected';
      const allocateLost = raced.right.status === 'rejected';
      expect(reverseLost).not.toBe(allocateLost);

      const stored = await prisma.salesOrder.findUniqueOrThrow({
        where: { id: order.id },
      });
      const reversals = await prisma.stockMovement.count({
        where: { reversesMovementId: original.id },
      });
      if (raced.left.status === 'rejected') {
        expect(raced.left.reason).toBeInstanceOf(StockInsufficientError);
        expect(reversals).toBe(0);
        expect(stored.status).toBe('ALLOCATED');
        await expectBin(bin.productId, bin.locationId, '1.0000', '1.0000');
      } else if (raced.right.status === 'rejected') {
        expect(raced.right.reason).toBeInstanceOf(
          OutboundInsufficientStockError,
        );
        expect(reversals).toBe(1);
        expect(stored.status).toBe('CONFIRMED');
        await expectBin(bin.productId, bin.locationId, '0.0000', '0.0000');
      }
      await expectNewMovementsAudited(before, bin.productId, bin.locationId);
    }
  });

  it('replays a second count that reuses the same idempotency key', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('10.0000');
      const before = await movementIds(bin.productId, bin.locationId);
      const idempotencyKey = key(`dup-count-${round}`);
      const send = () =>
        postAdjustment(bin.productId, bin.locationId, idempotencyKey, {
          countedQuantity: '7.0000',
        });

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        send,
        send,
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      expect(raced.left.status).toBe('fulfilled');
      expect(raced.right.status).toBe('fulfilled');
      if (
        raced.left.status === 'fulfilled' &&
        raced.right.status === 'fulfilled'
      ) {
        expect(
          [raced.left.value.replayed, raced.right.value.replayed].sort(),
        ).toEqual([false, true]);
        expect(raced.left.value.movement.id).toBe(
          raced.right.value.movement.id,
        );
      }
      expect(
        await prisma.stockMovement.count({
          where: { createdByUserId: actor.userId, idempotencyKey },
        }),
      ).toBe(1);
      await expectBin(bin.productId, bin.locationId, '7.0000', '0.0000');
      await expectNewMovementsAudited(before, bin.productId, bin.locationId);
    }
  });

  it('replays a second write-off that reuses the same idempotency key', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('5.0000');
      const idempotencyKey = key(`dup-delta-${round}`);
      const send = () =>
        postAdjustment(bin.productId, bin.locationId, idempotencyKey, {
          quantityDelta: '-5.0000',
        });

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        send,
        send,
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      assertSettledClean(raced.left);
      assertSettledClean(raced.right);
      expect(raced.left.status).toBe('fulfilled');
      expect(raced.right.status).toBe('fulfilled');
      if (
        raced.left.status === 'fulfilled' &&
        raced.right.status === 'fulfilled'
      ) {
        expect(
          [raced.left.value.replayed, raced.right.value.replayed].sort(),
        ).toEqual([false, true]);
      }
      await expectBin(bin.productId, bin.locationId, '0.0000', '0.0000');
      expect(
        await prisma.stockMovement.count({
          where: { createdByUserId: actor.userId, idempotencyKey },
        }),
      ).toBe(1);
    }
  });

  it('rejects a concurrent reuse of an idempotency key when the body differs', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('10.0000');
      const idempotencyKey = key(`mismatch-${round}`);

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        () =>
          postAdjustment(bin.productId, bin.locationId, idempotencyKey, {
            countedQuantity: '7.0000',
          }),
        () =>
          postAdjustment(bin.productId, bin.locationId, idempotencyKey, {
            countedQuantity: '4.0000',
          }),
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      assertSettledClean(raced.left);
      assertSettledClean(raced.right);
      const leftLost = raced.left.status === 'rejected';
      const rightLost = raced.right.status === 'rejected';
      expect(leftLost).not.toBe(rightLost);
      const loser = leftLost ? raced.left : raced.right;
      if (loser.status === 'rejected') {
        expect(loser.reason).toBeInstanceOf(StockIdempotencyMismatchError);
      }
      expect(
        await prisma.stockMovement.count({
          where: { createdByUserId: actor.userId, idempotencyKey },
        }),
      ).toBe(1);
    }
  });

  it('replays a fractional count that reuses the same idempotency key', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('1.5000');
      const idempotencyKey = key(`dup-fraction-${round}`);
      const send = () =>
        postAdjustment(bin.productId, bin.locationId, idempotencyKey, {
          countedQuantity: '0.2500',
        });

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        send,
        send,
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      expect(raced.left.status).toBe('fulfilled');
      expect(raced.right.status).toBe('fulfilled');
      if (
        raced.left.status === 'fulfilled' &&
        raced.right.status === 'fulfilled'
      ) {
        expect(
          [raced.left.value.replayed, raced.right.value.replayed].sort(),
        ).toEqual([false, true]);
        expect(raced.left.value.movement.id).toBe(
          raced.right.value.movement.id,
        );
      }
      await expectBin(bin.productId, bin.locationId, '0.2500', '0.0000');
      expect(
        await prisma.stockMovement.count({
          where: { createdByUserId: actor.userId, idempotencyKey },
        }),
      ).toBe(1);
    }
  });

  it('does not apply a positive delta twice when the key is reused', async () => {
    for (let round = 1; round <= ROUNDS; round += 1) {
      const bin = await stocked('5.0000');
      const idempotencyKey = key(`dup-plus-${round}`);
      const send = () =>
        postAdjustment(bin.productId, bin.locationId, idempotencyKey, {
          quantityDelta: '1.0000',
        });

      const raced = await raceWhileLocked(
        bin.productId,
        bin.locationId,
        send,
        send,
      );

      expect(raced.waiters).toBeGreaterThanOrEqual(2);
      expect(raced.left.status).toBe('fulfilled');
      expect(raced.right.status).toBe('fulfilled');
      if (
        raced.left.status === 'fulfilled' &&
        raced.right.status === 'fulfilled'
      ) {
        expect(
          [raced.left.value.replayed, raced.right.value.replayed].sort(),
        ).toEqual([false, true]);
      }
      await expectBin(bin.productId, bin.locationId, '6.0000', '0.0000');
      expect(
        await prisma.stockMovement.count({
          where: { createdByUserId: actor.userId, idempotencyKey },
        }),
      ).toBe(1);
    }
  });

  async function raceWhileLocked<T, U>(
    productId: string,
    locationId: string,
    left: () => Promise<T>,
    right: () => Promise<U>,
  ): Promise<{
    left: PromiseSettledResult<T>;
    right: PromiseSettledResult<U>;
    waiters: number;
  }> {
    let release!: () => void;
    let markHeld!: () => void;
    const held = new Promise<void>((resolve) => {
      markHeld = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transaction = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT on_hand
          FROM stock_balances
          WHERE product_id = ${productId}
            AND location_id = ${locationId}
          FOR UPDATE
        `;
        markHeld();
        await gate;
      },
      { timeout: 20_000 },
    );
    const watching = transaction.catch((error: unknown) => error);

    let failure: unknown;
    let outcome:
      | {
          left: PromiseSettledResult<T>;
          right: PromiseSettledResult<U>;
          waiters: number;
        }
      | undefined;
    try {
      const gateResult = await Promise.race([
        held.then(() => 'held' as const),
        watching,
      ]);
      if (gateResult instanceof Error) {
        throw gateResult;
      }
      const pending = Promise.allSettled([left(), right()]);
      const waiters = await waitForBalanceWaiters();
      release();
      const [leftResult, rightResult] = await pending;
      outcome = { left: leftResult, right: rightResult, waiters };
    } catch (error) {
      failure = error;
    } finally {
      release();
    }

    const finished = await watching;
    if (finished instanceof Error) {
      throw finished;
    }
    if (failure instanceof Error) {
      throw failure;
    }
    if (!outcome) {
      throw new Error('race did not finish');
    }
    return outcome;
  }

  async function waitForBalanceWaiters(): Promise<number> {
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      const rows = await probe.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock'
          AND query ILIKE '%stock_balances%'
          AND query ILIKE '%FOR UPDATE%'
      `;
      const count = Number(rows[0]?.count ?? 0);
      if (count >= 2) {
        return count;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    throw new Error('both requests did not wait on the balance lock');
  }

  async function confirmed(
    productId: string,
    orderedQty: string,
    suffix: string,
  ) {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty }],
      actor,
      idempotencyKey: key(suffix),
    });
    return confirmSalesOrder.execute(created.order.id, actor);
  }

  async function draft(
    suffix: string,
    lines: Array<{
      productId: string;
      fromLocationId: string;
      toLocationId: string;
      quantity: string;
    }>,
  ) {
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: warehouseId,
      lines,
      actor,
      idempotencyKey: key(suffix),
    });
    return created.transfer;
  }

  function postAdjustment(
    productId: string,
    locationId: string,
    idempotencyKey: string,
    quantity: { countedQuantity: string } | { quantityDelta: string },
  ) {
    return adjust.execute({
      productId,
      locationId,
      ...quantity,
      reasonCode: 'MISCOUNT',
      actor,
      idempotencyKey,
    });
  }

  function undo(movementId: string, note: string) {
    return reverse.execute({ movementId, note, actor });
  }

  async function openingMovement(productId: string, locationId: string) {
    return prisma.stockMovement.findFirstOrThrow({
      where: {
        productId,
        locationId,
        type: 'ADJUSTMENT',
        reversesMovementId: null,
        countedQuantity: null,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  function countTo(
    productId: string,
    locationId: string,
    countedQuantity: string,
    suffix: string,
  ) {
    return adjust.execute({
      productId,
      locationId,
      countedQuantity,
      reasonCode: 'MISCOUNT',
      actor,
      idempotencyKey: key(suffix),
    });
  }

  async function stocked(quantity: string) {
    const productId = await createProduct();
    const locationId = await placeBin();
    await adjust.execute({
      productId,
      locationId,
      quantityDelta: quantity,
      reasonCode: 'FOUND',
      actor,
      idempotencyKey: key('recv'),
    });
    return { productId, locationId };
  }

  async function createProduct() {
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}-${nextKey()}`.slice(0, 32),
        name: 'Adjustment race item',
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    return product.id;
  }

  async function placeBin() {
    const location = await prisma.location.create({
      data: {
        warehouseId,
        code: `B-${nextKey()}`,
        name: 'Adjustment race bin',
      },
    });
    return location.id;
  }

  async function movementIds(productId: string, locationId: string) {
    const rows = await prisma.stockMovement.findMany({
      where: { productId, locationId },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  async function expectNewMovementsAudited(
    before: Set<string>,
    productId: string,
    locationId: string,
  ) {
    const rows = await prisma.stockMovement.findMany({
      where: { productId, locationId, type: 'ADJUSTMENT' },
      select: { id: true },
    });
    const created = rows.filter((row) => !before.has(row.id));
    for (const movement of created) {
      expect(
        await prisma.auditLog.count({
          where: {
            entityId: movement.id,
            action: {
              in: [
                AUDITED_WRITES['stock.adjust'].action,
                AUDITED_WRITES['stock.reverse'].action,
              ],
            },
          },
        }),
      ).toBe(1);
    }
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

  function assertSettledClean(result: PromiseSettledResult<unknown>): void {
    if (result.status === 'fulfilled') {
      return;
    }
    const message =
      result.reason instanceof Error
        ? result.reason.message
        : String(result.reason);
    expect(message).not.toMatch(/40P01|deadlock/i);
    expect(message).not.toMatch(/CONCURRENCY_CONFLICT|P2034/);
  }

  function key(suffix: string) {
    return `${runId}-${suffix}-${nextKey()}`;
  }

  function nextKey() {
    seq += 1;
    return String(seq);
  }
});
