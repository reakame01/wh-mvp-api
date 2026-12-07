import type { AuditActor } from '../src/application/audit/audit-entry';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { ReverseAdjustmentUseCase } from '../src/application/stock/reverse-adjustment.use-case';
import { Role } from '../src/domain/auth/role';
import {
  InvalidStockInputError,
  LocationInactiveForStockError,
  ProductInactiveForStockError,
  StockAdjustmentAlreadyReversedError,
  StockAdjustmentNotReversibleError,
  StockInsufficientError,
  StockMovementNotFoundError,
} from '../src/domain/stock/stock.errors';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';

describe('adjustment reversal (integration)', () => {
  const prisma = new PrismaService();
  const ledger = new PrismaStockLedgerRepository(prisma);
  const adjust = new RecordAdjustmentUseCase(ledger);
  const reverse = new ReverseAdjustmentUseCase(ledger);

  const runId = `arv-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Manager };
  let categoryId = '';
  let warehouseId = '';
  let seq = 0;

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@reversal.test`,
        passwordHash: 'unused',
        fullName: 'Reversal',
        role: 'Manager',
      },
    });
    actor.userId = user.id;
    categoryId = (
      await prisma.category.create({
        data: { code: code('CAT'), name: 'Reversal' },
      })
    ).id;
    warehouseId = (
      await prisma.warehouse.create({
        data: { code: code('WH'), name: 'Reversal' },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('reverses a positive adjustment back to zero', async () => {
    const slot = await stocked('5', 'FOUND');
    const original = await latestMovement(slot);

    const reversal = await reverse.execute({
      movementId: original.id,
      note: 'Wrong bin',
      actor,
    });

    expect(reversal.type).toBe('ADJUSTMENT');
    expect(reversal.quantityDelta).toBe('-5.0000');
    expect(reversal.reasonCode).toBe('FOUND');
    expect(reversal.note).toBe('Wrong bin');
    expect(reversal.countedQuantity).toBeNull();
    expect(reversal.reversesMovementId).toBe(original.id);
    expect(reversal.idempotencyKey).toBe(`reversal:${original.id}`);
    expect(reversal.createdByUserId).toBe(actor.userId);
    await expectOnHand(slot, '0.0000');
    await expectUnchanged(original.id, '5.0000');
  });

  it('reverses a negative adjustment by adding the stock back', async () => {
    const slot = await stocked('8', 'FOUND');
    const lost = await adjust.execute(delta(slot, '-2', 'LOST'));

    const reversal = await reverse.execute({
      movementId: lost.movement.id,
      note: 'Found again',
      actor,
    });

    expect(reversal.quantityDelta).toBe('2.0000');
    expect(reversal.reasonCode).toBe('LOST');
    await expectOnHand(slot, '8.0000');
  });

  it('reverses a count without copying the counted quantity', async () => {
    const slot = await stocked('10', 'FOUND');
    const counted = await adjust.execute({
      ...slot,
      countedQuantity: '7',
      reasonCode: 'MISCOUNT',
      actor,
      idempotencyKey: key(),
    });

    const reversal = await reverse.execute({
      movementId: counted.movement.id,
      note: 'Count was wrong',
      actor,
    });

    expect(counted.movement.quantityDelta).toBe('-3.0000');
    expect(reversal.quantityDelta).toBe('3.0000');
    expect(reversal.countedQuantity).toBeNull();
    await expectOnHand(slot, '10.0000');
  });

  it('rejects a second reversal from the same user and from another user', async () => {
    const slot = await stocked('4', 'FOUND');
    const original = await latestMovement(slot);
    await reverse.execute({
      movementId: original.id,
      note: 'Once',
      actor,
    });
    const other = await prisma.user.create({
      data: {
        email: `${code('USR')}@reversal.test`,
        passwordHash: 'unused',
        fullName: 'Other',
        role: 'Admin',
      },
    });

    await expect(
      reverse.execute({ movementId: original.id, note: 'Again', actor }),
    ).rejects.toBeInstanceOf(StockAdjustmentAlreadyReversedError);
    await expect(
      reverse.execute({
        movementId: original.id,
        note: 'Again',
        actor: { userId: other.id, role: Role.Admin },
      }),
    ).rejects.toBeInstanceOf(StockAdjustmentAlreadyReversedError);
    await expectOnHand(slot, '0.0000');
    expect(await movementCount(slot)).toBe(2);
  });

  it('rejects reversing a reversal and a receipt', async () => {
    const slot = await stocked('3', 'FOUND');
    const original = await latestMovement(slot);
    const reversal = await reverse.execute({
      movementId: original.id,
      note: 'Undo',
      actor,
    });
    await expect(
      reverse.execute({
        movementId: reversal.id,
        note: 'Undo the undo',
        actor,
      }),
    ).rejects.toBeInstanceOf(StockAdjustmentNotReversibleError);
    await expectOnHand(slot, '0.0000');
  });

  it('rejects reversing a transfer movement', async () => {
    const slot = await emptySlot();
    const destination = await prisma.location.create({
      data: { warehouseId, code: code('BIN'), name: 'Destination' },
    });
    const transfer = await prisma.stockTransfer.create({
      data: {
        number: code('TR'),
        fromWarehouseId: warehouseId,
        toWarehouseId: warehouseId,
        status: 'DRAFT',
        createdByUserId: actor.userId,
        idempotencyKey: key(),
        lines: {
          create: {
            lineNumber: 1,
            productId: slot.productId,
            fromLocationId: slot.locationId,
            toLocationId: destination.id,
            quantity: '1',
          },
        },
      },
      include: { lines: true },
    });
    const transferMove = await prisma.stockMovement.create({
      data: {
        productId: slot.productId,
        locationId: slot.locationId,
        type: 'TRANSFER_OUT',
        quantityDelta: '-1',
        createdByUserId: actor.userId,
        idempotencyKey: key(),
        stockTransferLineId: transfer.lines[0].id,
      },
    });

    await expect(
      reverse.execute({
        movementId: transferMove.id,
        note: 'Undo transfer',
        actor,
      }),
    ).rejects.toBeInstanceOf(StockAdjustmentNotReversibleError);
  });

  it('returns not found for an unknown movement', async () => {
    await expect(
      reverse.execute({
        movementId: 'missing-movement',
        note: 'Undo',
        actor,
      }),
    ).rejects.toBeInstanceOf(StockMovementNotFoundError);
  });

  it('allows a reversal that leaves on-hand equal to reserved', async () => {
    const slot = await stocked('2', 'FOUND');
    const extra = await adjust.execute(delta(slot, '3', 'FOUND'));
    await prisma.stockBalance.update({
      where: { productId_locationId: slot },
      data: { reserved: '2' },
    });

    const reversal = await reverse.execute({
      movementId: extra.movement.id,
      note: 'Back to the reserved quantity',
      actor,
    });

    expect(reversal.quantityDelta).toBe('-3.0000');
    await expectOnHand(slot, '2.0000');
  });

  it('rejects a reversal that would drop on-hand below reserved', async () => {
    const slot = await stocked('5', 'FOUND');
    const original = await latestMovement(slot);
    await prisma.stockBalance.update({
      where: { productId_locationId: slot },
      data: { reserved: '3' },
    });

    await expect(
      reverse.execute({ movementId: original.id, note: 'Undo', actor }),
    ).rejects.toBeInstanceOf(StockInsufficientError);
    await expectOnHand(slot, '5.0000');
    expect(await movementCount(slot)).toBe(1);
  });

  it('allows a reversal that lowers stock in a closed bin', async () => {
    const slot = await stocked('5', 'FOUND');
    const original = await latestMovement(slot);
    await prisma.location.update({
      where: { id: slot.locationId },
      data: { isActive: false },
    });

    const reversal = await reverse.execute({
      movementId: original.id,
      note: 'Clear closed bin',
      actor,
    });

    expect(reversal.quantityDelta).toBe('-5.0000');
    await expectOnHand(slot, '0.0000');
  });

  it('rejects a reversal that raises stock on an inactive bin or product, product first', async () => {
    const closedBin = await stocked('6', 'FOUND');
    const lost = await adjust.execute(delta(closedBin, '-2', 'LOST'));
    await prisma.location.update({
      where: { id: closedBin.locationId },
      data: { isActive: false },
    });
    await expect(
      reverse.execute({ movementId: lost.movement.id, note: 'Undo', actor }),
    ).rejects.toBeInstanceOf(LocationInactiveForStockError);
    await expectOnHand(closedBin, '4.0000');

    const closedProduct = await stocked('6', 'FOUND');
    const lostOnProduct = await adjust.execute(
      delta(closedProduct, '-2', 'LOST'),
    );
    await prisma.product.update({
      where: { id: closedProduct.productId },
      data: { isActive: false },
    });
    await prisma.location.update({
      where: { id: closedProduct.locationId },
      data: { isActive: false },
    });
    await expect(
      reverse.execute({
        movementId: lostOnProduct.movement.id,
        note: 'Undo',
        actor,
      }),
    ).rejects.toBeInstanceOf(ProductInactiveForStockError);
    await expectOnHand(closedProduct, '4.0000');
  });

  it('rejects a blank or over-long note and stores a trimmed 500-character note', async () => {
    const slot = await stocked('2', 'FOUND');
    const original = await latestMovement(slot);
    const before = await movementCount(slot);

    await expect(
      reverse.execute({ movementId: original.id, note: '   ', actor }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
    await expect(
      reverse.execute({ movementId: original.id, actor }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
    await expect(
      reverse.execute({
        movementId: original.id,
        note: 'a'.repeat(501),
        actor,
      }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
    expect(await movementCount(slot)).toBe(before);

    const body = 'b'.repeat(500);
    const reversal = await reverse.execute({
      movementId: original.id,
      note: `  ${body}  `,
      actor,
    });
    expect(reversal.note).toBe(body);
    await expectOnHand(slot, '0.0000');
  });

  it('writes one reversal audit row and none when the reversal is rejected', async () => {
    const slot = await stocked('5', 'FOUND');
    const original = await latestMovement(slot);
    const auditsBefore = await reversalAuditCount();

    await expect(
      reverse.execute({ movementId: 'missing-for-audit', note: 'Undo', actor }),
    ).rejects.toBeInstanceOf(StockMovementNotFoundError);
    await prisma.stockBalance.update({
      where: { productId_locationId: slot },
      data: { reserved: '5' },
    });
    await expect(
      reverse.execute({ movementId: original.id, note: 'Undo', actor }),
    ).rejects.toBeInstanceOf(StockInsufficientError);
    expect(await reversalAuditCount()).toBe(auditsBefore);

    await prisma.stockBalance.update({
      where: { productId_locationId: slot },
      data: { reserved: '0' },
    });
    const reversal = await reverse.execute({
      movementId: original.id,
      note: 'Counted wrong',
      actor,
    });
    const entries = await prisma.auditLog.findMany({
      where: { entityId: reversal.id, action: 'STOCK_ADJUSTMENT_REVERSED' },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0].entityType).toBe('STOCK_MOVEMENT');
    expect(entries[0].before).toBeNull();
    expect(entries[0].after).toMatchObject({
      reversesMovementId: original.id,
      quantityDelta: '-5.0000',
    });
    const metadata = entries[0].metadata as {
      balances: Array<{
        before: { onHand: string };
        after: { onHand: string };
      }>;
      movementIds: string[];
    };
    expect(metadata.movementIds).toEqual([reversal.id]);
    expect(metadata.balances[0].before.onHand).toBe('5.0000');
    expect(metadata.balances[0].after.onHand).toBe('0.0000');
  });

  function code(prefix: string): string {
    seq += 1;
    return `${prefix}-${runId}-${seq}`;
  }

  function key(): string {
    return code('KEY');
  }

  type Slot = { productId: string; locationId: string };

  function delta(slot: Slot, quantityDelta: string, reasonCode: string) {
    return {
      ...slot,
      quantityDelta,
      reasonCode,
      actor,
      idempotencyKey: key(),
    };
  }

  async function emptySlot(): Promise<Slot> {
    const product = await prisma.product.create({
      data: {
        sku: code('SKU'),
        name: 'Reversal item',
        categoryId,
        unit: 'EA',
        reorderPoint: '0',
      },
    });
    const location = await prisma.location.create({
      data: { warehouseId, code: code('BIN'), name: 'Reversal bin' },
    });
    return { productId: product.id, locationId: location.id };
  }

  async function stocked(onHand: string, reasonCode: string): Promise<Slot> {
    const slot = await emptySlot();
    await adjust.execute(delta(slot, onHand, reasonCode));
    return slot;
  }

  async function latestMovement(slot: Slot) {
    return prisma.stockMovement.findFirstOrThrow({
      where: slot,
      orderBy: { createdAt: 'desc' },
    });
  }

  async function expectUnchanged(id: string, quantityDelta: string) {
    const row = await prisma.stockMovement.findUniqueOrThrow({ where: { id } });
    expect(row.quantityDelta.toFixed(4)).toBe(quantityDelta);
    expect(row.reversesMovementId).toBeNull();
    expect(row.note).toBeNull();
  }

  async function expectOnHand(slot: Slot, expected: string): Promise<void> {
    const balance = await prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: slot },
    });
    expect(balance.onHand.toFixed(4)).toBe(expected);
    const sum = await prisma.stockMovement.aggregate({
      where: slot,
      _sum: { quantityDelta: true },
    });
    expect(sum._sum.quantityDelta?.toFixed(4)).toBe(expected);
  }

  async function movementCount(slot: Slot): Promise<number> {
    return prisma.stockMovement.count({ where: slot });
  }

  async function reversalAuditCount(): Promise<number> {
    return prisma.auditLog.count({
      where: {
        actorUserId: actor.userId,
        action: 'STOCK_ADJUSTMENT_REVERSED',
      },
    });
  }
});
