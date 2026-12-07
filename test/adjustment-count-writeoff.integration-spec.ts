import type { AuditActor } from '../src/application/audit/audit-entry';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { Role } from '../src/domain/auth/role';
import {
  InvalidStockInputError,
  LocationInactiveForStockError,
  ProductInactiveForStockError,
  StockIdempotencyMismatchError,
  StockInsufficientError,
  StockNoVarianceError,
} from '../src/domain/stock/stock.errors';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';

describe('adjustment count and write-off (integration)', () => {
  const prisma = new PrismaService();
  const adjust = new RecordAdjustmentUseCase(
    new PrismaStockLedgerRepository(prisma),
  );

  const runId = `acw-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Staff };
  let categoryId = '';
  let warehouseId = '';
  let seq = 0;

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@count-writeoff.test`,
        passwordHash: 'unused',
        fullName: 'Count writeoff',
        role: 'Staff',
      },
    });
    actor.userId = user.id;
    categoryId = (
      await prisma.category.create({
        data: { code: code('CAT'), name: 'Count' },
      })
    ).id;
    warehouseId = (
      await prisma.warehouse.create({
        data: { code: code('WH'), name: 'Count' },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('count mode', () => {
    it('adds the variance when the count is above on-hand', async () => {
      const slot = await stockedSlot('10');
      const result = await adjust.execute(count(slot, '12'));

      expect(result.replayed).toBe(false);
      expect(result.movement.quantityDelta).toBe('2.0000');
      expect(result.movement.countedQuantity).toBe('12.0000');
      await expectOnHand(slot, '12.0000');
    });

    it('removes the variance when the count is below on-hand', async () => {
      const slot = await stockedSlot('10');
      const result = await adjust.execute(count(slot, '7'));

      expect(result.movement.quantityDelta).toBe('-3.0000');
      expect(result.movement.countedQuantity).toBe('7.0000');
      await expectOnHand(slot, '7.0000');
    });

    it('writes nothing and keeps the key free when the count equals on-hand', async () => {
      const slot = await stockedSlot('10');
      const idempotencyKey = key();
      const movementsBefore = await movementCount(slot);
      const auditsBefore = await adjustAuditCount();

      await expect(
        adjust.execute({ ...count(slot, '10'), idempotencyKey }),
      ).rejects.toBeInstanceOf(StockNoVarianceError);

      expect(await movementCount(slot)).toBe(movementsBefore);
      expect(await adjustAuditCount()).toBe(auditsBefore);
      await expectOnHand(slot, '10.0000');

      const retry = await adjust.execute({
        ...count(slot, '11'),
        idempotencyKey,
      });
      expect(retry.replayed).toBe(false);
      expect(retry.movement.quantityDelta).toBe('1.0000');
    });

    it('counts a slot that has no balance row yet', async () => {
      const slot = await emptySlot();
      const result = await adjust.execute(count(slot, '5'));

      expect(result.movement.quantityDelta).toBe('5.0000');
      await expectOnHand(slot, '5.0000');
    });

    it('does not create a balance row for a zero count on an empty slot', async () => {
      const slot = await emptySlot();

      await expect(adjust.execute(count(slot, '0'))).rejects.toBeInstanceOf(
        StockNoVarianceError,
      );
      expect(await findBalance(slot)).toBeNull();
    });

    it('rejects a count that would leave on-hand below reserved', async () => {
      const slot = await stockedSlot('10');
      await prisma.stockBalance.update({
        where: { productId_locationId: slot },
        data: { reserved: '6' },
      });
      const movementsBefore = await movementCount(slot);

      await expect(adjust.execute(count(slot, '5'))).rejects.toBeInstanceOf(
        StockInsufficientError,
      );
      expect(await movementCount(slot)).toBe(movementsBefore);
      await expectOnHand(slot, '10.0000');
    });

    it('rejects both, neither, negative, and over-precise quantities', async () => {
      const slot = await stockedSlot('1');
      const base = {
        ...slot,
        reasonCode: 'MISCOUNT',
        actor,
      };

      await expect(
        adjust.execute({
          ...base,
          quantityDelta: '1',
          countedQuantity: '1',
          idempotencyKey: key(),
        }),
      ).rejects.toBeInstanceOf(InvalidStockInputError);
      await expect(
        adjust.execute({ ...base, idempotencyKey: key() }),
      ).rejects.toBeInstanceOf(InvalidStockInputError);
      await expect(adjust.execute(count(slot, '-1'))).rejects.toBeInstanceOf(
        InvalidStockInputError,
      );
      await expect(
        adjust.execute(count(slot, '1.00001')),
      ).rejects.toBeInstanceOf(InvalidStockInputError);
    });
  });

  describe('write-off on closed stock', () => {
    it('allows a negative delta and a count-down on an inactive bin', async () => {
      const slot = await stockedSlot('10');
      await prisma.location.update({
        where: { id: slot.locationId },
        data: { isActive: false },
      });

      await adjust.execute(delta(slot, '-4', 'DAMAGED'));
      await adjust.execute(count(slot, '2'));
      await expectOnHand(slot, '2.0000');
    });

    it('allows a negative delta on an inactive product', async () => {
      const slot = await stockedSlot('10');
      await prisma.product.update({
        where: { id: slot.productId },
        data: { isActive: false },
      });

      await adjust.execute(delta(slot, '-10', 'LOST'));
      await expectOnHand(slot, '0.0000');
    });

    it('rejects a positive delta or count-up on inactive stock, product first', async () => {
      const slot = await stockedSlot('3');
      await prisma.location.update({
        where: { id: slot.locationId },
        data: { isActive: false },
      });
      await expect(
        adjust.execute(delta(slot, '1', 'FOUND')),
      ).rejects.toBeInstanceOf(LocationInactiveForStockError);
      await expect(adjust.execute(count(slot, '5'))).rejects.toBeInstanceOf(
        LocationInactiveForStockError,
      );

      await prisma.product.update({
        where: { id: slot.productId },
        data: { isActive: false },
      });
      await expect(
        adjust.execute(delta(slot, '1', 'FOUND')),
      ).rejects.toBeInstanceOf(ProductInactiveForStockError);
      await expectOnHand(slot, '3.0000');
    });

    it('reports insufficient for a short write-off on an inactive bin', async () => {
      const slot = await stockedSlot('3');
      await prisma.location.update({
        where: { id: slot.locationId },
        data: { isActive: false },
      });

      await expect(
        adjust.execute(delta(slot, '-5', 'LOST')),
      ).rejects.toBeInstanceOf(StockInsufficientError);
      await expectOnHand(slot, '3.0000');
    });
  });

  describe('idempotency body check', () => {
    it('replays a matching body after normalization', async () => {
      const slot = await stockedSlot('10');
      const idempotencyKey = key();
      const first = await adjust.execute({
        ...delta(slot, '-2', 'DAMAGED'),
        note: 'Forklift',
        idempotencyKey,
      });
      const auditsBefore = await adjustAuditCount();

      const replay = await adjust.execute({
        ...delta(slot, '-2.0000', 'damaged'),
        note: '  Forklift  ',
        idempotencyKey: ` ${idempotencyKey} `,
      });

      expect(replay.replayed).toBe(true);
      expect(replay.movement.id).toBe(first.movement.id);
      expect(await adjustAuditCount()).toBe(auditsBefore);
      await expectOnHand(slot, '8.0000');
    });

    it('rejects a reused key when any field or the mode changes', async () => {
      const slot = await stockedSlot('10');
      const other = await stockedSlot('10');
      const idempotencyKey = key();
      const original = {
        ...delta(slot, '-1', 'DAMAGED'),
        note: 'n',
        idempotencyKey,
      };
      await adjust.execute(original);
      const movementsBefore = await movementCount(slot);

      const variants = [
        { productId: other.productId },
        { locationId: other.locationId },
        { quantityDelta: '-2' },
        { reasonCode: 'LOST' },
        { note: 'changed' },
        { quantityDelta: undefined, countedQuantity: '9' },
      ];
      for (const patch of variants) {
        await expect(
          adjust.execute({ ...original, ...patch }),
        ).rejects.toBeInstanceOf(StockIdempotencyMismatchError);
      }

      expect(await movementCount(slot)).toBe(movementsBefore);
      await expectOnHand(slot, '9.0000');
    });

    it('replays a count with its original movement after on-hand moved', async () => {
      const slot = await stockedSlot('10');
      const idempotencyKey = key();
      const first = await adjust.execute({
        ...count(slot, '7'),
        idempotencyKey,
      });
      await adjust.execute(delta(slot, '5', 'FOUND'));

      const replay = await adjust.execute({
        ...count(slot, '7'),
        idempotencyKey,
      });

      expect(replay.replayed).toBe(true);
      expect(replay.movement.id).toBe(first.movement.id);
      expect(replay.movement.quantityDelta).toBe('-3.0000');
      await expectOnHand(slot, '12.0000');
    });

    it('lets exactly one of two racing bodies with the same key win', async () => {
      const slot = await stockedSlot('10');
      const idempotencyKey = key();

      const results = await Promise.allSettled([
        adjust.execute({ ...delta(slot, '-1', 'DAMAGED'), idempotencyKey }),
        adjust.execute({ ...delta(slot, '-2', 'DAMAGED'), idempotencyKey }),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      );
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(StockIdempotencyMismatchError);
      expect(
        await prisma.stockMovement.count({
          where: { createdByUserId: actor.userId, idempotencyKey },
        }),
      ).toBe(1);
      await expectLedgerMatchesBalance(slot);
    });
  });

  describe('input hardening', () => {
    it.each(['grn:', 'ship:', 'transfer-out:', 'transfer-in:', 'reversal:'])(
      'rejects a client key that starts with %s',
      async (prefix) => {
        const slot = await stockedSlot('1');
        await expect(
          adjust.execute({
            ...delta(slot, '1', 'FOUND'),
            idempotencyKey: `${prefix}${key()}`,
          }),
        ).rejects.toBeInstanceOf(InvalidStockInputError);
      },
    );

    it('accepts a 500-character note and rejects 501', async () => {
      const slot = await stockedSlot('1');
      await expect(
        adjust.execute({
          ...delta(slot, '1', 'OTHER'),
          note: 'x'.repeat(500),
        }),
      ).resolves.toMatchObject({ replayed: false });
      await expect(
        adjust.execute({
          ...delta(slot, '1', 'OTHER'),
          note: 'x'.repeat(501),
        }),
      ).rejects.toBeInstanceOf(InvalidStockInputError);
    });
  });

  describe('audit', () => {
    it('records countedQuantity and stock effects for a count', async () => {
      const slot = await stockedSlot('10');
      const result = await adjust.execute(count(slot, '7'));

      const entries = await prisma.auditLog.findMany({
        where: { entityId: result.movement.id, action: 'STOCK_ADJUSTED' },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0].before).toBeNull();
      expect(entries[0].after).toMatchObject({
        quantityDelta: '-3.0000',
        countedQuantity: '7.0000',
      });
      expect(JSON.stringify(entries[0].metadata)).toContain('10.0000');
      expect(JSON.stringify(entries[0].metadata)).toContain('7.0000');
    });

    it('keeps the Stage 7 shape for a delta adjustment', async () => {
      const slot = await stockedSlot('10');
      const result = await adjust.execute(delta(slot, '-1', 'DAMAGED'));

      const entry = await prisma.auditLog.findFirstOrThrow({
        where: { entityId: result.movement.id, action: 'STOCK_ADJUSTED' },
      });
      expect(entry.after).not.toHaveProperty('countedQuantity');
    });

    it('writes no audit entry for a rejected request', async () => {
      const slot = await stockedSlot('3');
      const auditsBefore = await adjustAuditCount();

      await expect(
        adjust.execute(delta(slot, '-5', 'LOST')),
      ).rejects.toBeInstanceOf(StockInsufficientError);
      await expect(
        adjust.execute({
          ...delta(slot, '1', 'FOUND'),
          idempotencyKey: 'grn:x',
        }),
      ).rejects.toBeInstanceOf(InvalidStockInputError);

      expect(await adjustAuditCount()).toBe(auditsBefore);
    });
  });

  type Slot = { productId: string; locationId: string };

  function code(prefix: string): string {
    seq += 1;
    return `${prefix}-${runId}-${seq}`.toUpperCase();
  }

  function key(): string {
    seq += 1;
    return `${runId}-k-${seq}`;
  }

  function delta(slot: Slot, quantityDelta: string, reasonCode: string) {
    return {
      ...slot,
      quantityDelta,
      reasonCode,
      actor,
      idempotencyKey: key(),
    };
  }

  function count(slot: Slot, countedQuantity: string) {
    return {
      ...slot,
      countedQuantity,
      reasonCode: 'MISCOUNT',
      actor,
      idempotencyKey: key(),
    };
  }

  async function emptySlot(): Promise<Slot> {
    const product = await prisma.product.create({
      data: {
        sku: code('SKU'),
        name: 'Count item',
        categoryId,
        unit: 'EA',
        reorderPoint: '0',
      },
    });
    const location = await prisma.location.create({
      data: { warehouseId, code: code('BIN'), name: 'Count bin' },
    });
    return { productId: product.id, locationId: location.id };
  }

  async function stockedSlot(onHand: string): Promise<Slot> {
    const slot = await emptySlot();
    await adjust.execute(delta(slot, onHand, 'FOUND'));
    return slot;
  }

  async function findBalance(slot: Slot) {
    return prisma.stockBalance.findUnique({
      where: { productId_locationId: slot },
    });
  }

  async function expectOnHand(slot: Slot, expected: string): Promise<void> {
    const balance = await findBalance(slot);
    expect(balance?.onHand.toFixed(4)).toBe(expected);
    await expectLedgerMatchesBalance(slot);
  }

  async function expectLedgerMatchesBalance(slot: Slot): Promise<void> {
    const balance = await findBalance(slot);
    const sum = await prisma.stockMovement.aggregate({
      where: slot,
      _sum: { quantityDelta: true },
    });
    expect((sum._sum.quantityDelta ?? 0).toString()).toBe(
      balance ? balance.onHand.toString() : '0',
    );
  }

  async function movementCount(slot: Slot): Promise<number> {
    return prisma.stockMovement.count({ where: slot });
  }

  async function adjustAuditCount(): Promise<number> {
    return prisma.auditLog.count({
      where: { actorUserId: actor.userId, action: 'STOCK_ADJUSTED' },
    });
  }
});
