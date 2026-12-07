import type { AuditActor } from '../src/application/audit/audit-entry';
import { ListStockMovementsUseCase } from '../src/application/stock/list-stock-movements.use-case';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { ReverseAdjustmentUseCase } from '../src/application/stock/reverse-adjustment.use-case';
import { Role } from '../src/domain/auth/role';
import type { StockMovementType } from '../src/domain/stock/stock-movement';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';

describe('stock movement reads (integration)', () => {
  const prisma = new PrismaService();
  const ledger = new PrismaStockLedgerRepository(prisma);
  const list = new ListStockMovementsUseCase(ledger);
  const adjust = new RecordAdjustmentUseCase(ledger);
  const reverse = new ReverseAdjustmentUseCase(ledger);

  const runId = `reads-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Manager };
  let warehouseId = '';
  let productId = '';
  let binId = '';
  let seq = 0;

  let reversedId = '';
  let reversalId = '';
  let lostId = '';
  let countedId = '';
  const byType: Partial<Record<StockMovementType, string>> = {};
  const replayInput = {
    productId: '',
    locationId: '',
    quantityDelta: '10',
    reasonCode: 'FOUND',
    actor,
    idempotencyKey: '',
  };

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@reads.test`,
        passwordHash: 'unused',
        fullName: 'Reads',
        role: 'Manager',
      },
    });
    actor.userId = user.id;
    const category = await prisma.category.create({
      data: { code: code('CAT'), name: 'Reads' },
    });
    warehouseId = (
      await prisma.warehouse.create({
        data: { code: code('WH'), name: 'Reads' },
      })
    ).id;
    productId = (
      await prisma.product.create({
        data: {
          sku: code('SKU'),
          name: 'Reads',
          categoryId: category.id,
          unit: 'ea',
          reorderPoint: '0',
        },
      })
    ).id;
    binId = (
      await prisma.location.create({
        data: { warehouseId, code: code('BIN'), name: 'Reads' },
      })
    ).id;
    replayInput.productId = productId;
    replayInput.locationId = binId;
    replayInput.idempotencyKey = key();

    const posted = await adjust.execute(replayInput);
    reversedId = posted.movement.id;
    byType.ADJUSTMENT = reversedId;
    reversalId = (
      await reverse.execute({
        movementId: reversedId,
        note: 'Undo seed',
        actor,
      })
    ).id;

    await adjust.execute(delta('8', 'FOUND'));
    lostId = (await adjust.execute(delta('-1', 'LOST'))).movement.id;
    countedId = (
      await adjust.execute({
        productId,
        locationId: binId,
        countedQuantity: '5',
        reasonCode: 'MISCOUNT',
        actor,
        idempotencyKey: key(),
      })
    ).movement.id;

    await seedOtherTypes();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('returns each movement type on its own and every type together', async () => {
    for (const type of [
      'ADJUSTMENT',
      'RECEIPT',
      'ISSUE',
      'TRANSFER_OUT',
      'TRANSFER_IN',
    ] as const) {
      const page = await listOf({ type });
      expect(page.data.length).toBeGreaterThan(0);
      expect(page.data.every((row) => row.type === type)).toBe(true);
      expect(page.data.some((row) => row.id === byType[type])).toBe(true);
    }

    const all = await listOf({});
    expect(new Set(all.data.map((row) => row.type))).toEqual(
      new Set([
        'ADJUSTMENT',
        'RECEIPT',
        'ISSUE',
        'TRANSFER_OUT',
        'TRANSFER_IN',
      ]),
    );
  });

  it('filters by reason and combines the reason with type and product', async () => {
    const lost = await listOf({ reasonCode: 'LOST' });
    expect(lost.data.map((row) => row.id)).toEqual([lostId]);

    const found = await listOf({ type: 'ADJUSTMENT', reasonCode: 'FOUND' });
    expect(found.data.length).toBeGreaterThan(0);
    expect(
      found.data.every(
        (row) => row.type === 'ADJUSTMENT' && row.reasonCode === 'FOUND',
      ),
    ).toBe(true);
    expect(found.data.some((row) => row.id === reversedId)).toBe(true);
  });

  it('returns an empty page when a reason is combined with another type', async () => {
    const page = await listOf({ type: 'RECEIPT', reasonCode: 'FOUND' });
    expect(page.data).toEqual([]);
    expect(page.meta.total).toBe(0);
  });

  it('reads both reversal links and the counted quantity', async () => {
    const original = await ledger.findMovementById(reversedId);
    const reversal = await ledger.findMovementById(reversalId);
    expect(original?.reversesMovementId).toBeNull();
    expect(original?.reversedByMovementId).toBe(reversalId);
    expect(reversal?.reversesMovementId).toBe(reversedId);
    expect(reversal?.reversedByMovementId).toBeNull();

    const page = await listOf({});
    const listedOriginal = page.data.find((row) => row.id === reversedId);
    const listedReversal = page.data.find((row) => row.id === reversalId);
    const listedReceipt = page.data.find((row) => row.id === byType.RECEIPT);
    const listedCount = page.data.find((row) => row.id === countedId);
    expect(listedOriginal?.reversedByMovementId).toBe(reversalId);
    expect(listedReversal?.reversesMovementId).toBe(reversedId);
    expect(listedReceipt?.reversesMovementId).toBeNull();
    expect(listedReceipt?.reversedByMovementId).toBeNull();
    expect(listedCount?.countedQuantity).toBe('5.0000');
    expect(listedReceipt?.countedQuantity).toBeNull();

    expect(await ledger.findMovementById('missing-movement')).toBeNull();
  });

  it('replays a reversed adjustment with the reversal id filled in', async () => {
    const replay = await adjust.execute(replayInput);
    expect(replay.replayed).toBe(true);
    expect(replay.movement.reversedByMovementId).toBe(reversalId);
  });

  it('reads a count and a receipt by id without inventing a reversal', async () => {
    const counted = await ledger.findMovementById(countedId);
    const receipt = await ledger.findMovementById(byType.RECEIPT ?? '');

    expect(counted?.countedQuantity).toBe('5.0000');
    expect(counted?.reversesMovementId).toBeNull();
    expect(counted?.reversedByMovementId).toBeNull();
    expect(receipt?.type).toBe('RECEIPT');
    expect(receipt?.countedQuantity).toBeNull();
    expect(receipt?.reversesMovementId).toBeNull();
    expect(receipt?.reversedByMovementId).toBeNull();
  });

  it('includes the reversal when filtering by the original reason', async () => {
    const found = await listOf({ reasonCode: 'FOUND' });
    expect(found.data.some((row) => row.id === reversalId)).toBe(true);
    expect(
      found.data.find((row) => row.id === reversalId)?.reversesMovementId,
    ).toBe(reversedId);
  });

  function listOf(query: {
    type?: StockMovementType;
    reasonCode?: 'FOUND' | 'LOST';
  }) {
    return list.execute({
      page: 1,
      pageSize: 50,
      productId,
      ...query,
    });
  }

  function delta(quantityDelta: string, reasonCode: 'FOUND' | 'LOST') {
    return {
      productId,
      locationId: binId,
      quantityDelta,
      reasonCode,
      actor,
      idempotencyKey: key(),
    };
  }

  async function seedOtherTypes(): Promise<void> {
    const supplier = await prisma.supplier.create({
      data: { code: code('SUP'), name: 'Reads' },
    });
    const purchaseOrder = await prisma.purchaseOrder.create({
      data: {
        number: code('PO'),
        supplierId: supplier.id,
        status: 'ORDERED',
        createdByUserId: actor.userId,
        idempotencyKey: key(),
        lines: {
          create: { lineNumber: 1, productId, orderedQty: '1' },
        },
      },
      include: { lines: true },
    });
    const receipt = await prisma.goodsReceipt.create({
      data: {
        number: code('GRN'),
        purchaseOrderId: purchaseOrder.id,
        createdByUserId: actor.userId,
        idempotencyKey: key(),
        lines: {
          create: {
            lineNumber: 1,
            purchaseOrderLineId: purchaseOrder.lines[0].id,
            locationId: binId,
            quantityReceived: '1',
          },
        },
      },
      include: { lines: true },
    });
    byType.RECEIPT = (
      await prisma.stockMovement.create({
        data: {
          productId,
          locationId: binId,
          type: 'RECEIPT',
          quantityDelta: '1',
          createdByUserId: actor.userId,
          idempotencyKey: key(),
          goodsReceiptLineId: receipt.lines[0].id,
        },
      })
    ).id;

    const customer = await prisma.customer.create({
      data: { code: code('CUS'), name: 'Reads' },
    });
    const salesOrder = await prisma.salesOrder.create({
      data: {
        number: code('SO'),
        customerId: customer.id,
        warehouseId,
        status: 'ALLOCATED',
        createdByUserId: actor.userId,
        idempotencyKey: key(),
        lines: {
          create: { lineNumber: 1, productId, orderedQty: '1' },
        },
      },
      include: { lines: true },
    });
    const allocation = await prisma.stockAllocation.create({
      data: {
        salesOrderId: salesOrder.id,
        salesOrderLineId: salesOrder.lines[0].id,
        productId,
        locationId: binId,
        quantity: '1',
        status: 'ACTIVE',
        createdByUserId: actor.userId,
      },
    });
    byType.ISSUE = (
      await prisma.stockMovement.create({
        data: {
          productId,
          locationId: binId,
          type: 'ISSUE',
          quantityDelta: '-1',
          createdByUserId: actor.userId,
          idempotencyKey: key(),
          stockAllocationId: allocation.id,
        },
      })
    ).id;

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
            productId,
            fromLocationId: binId,
            toLocationId: destination.id,
            quantity: '1',
          },
        },
      },
      include: { lines: true },
    });
    const lineId = transfer.lines[0].id;
    byType.TRANSFER_OUT = (
      await prisma.stockMovement.create({
        data: {
          productId,
          locationId: binId,
          type: 'TRANSFER_OUT',
          quantityDelta: '-1',
          createdByUserId: actor.userId,
          idempotencyKey: key(),
          stockTransferLineId: lineId,
        },
      })
    ).id;
    byType.TRANSFER_IN = (
      await prisma.stockMovement.create({
        data: {
          productId,
          locationId: destination.id,
          type: 'TRANSFER_IN',
          quantityDelta: '1',
          createdByUserId: actor.userId,
          idempotencyKey: key(),
          stockTransferLineId: lineId,
        },
      })
    ).id;
  }

  function code(prefix: string): string {
    seq += 1;
    return `${prefix}-${runId}-${seq}`;
  }

  function key(): string {
    return code('KEY');
  }
});
