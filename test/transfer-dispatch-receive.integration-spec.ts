import { Role } from '../src/domain/auth/role';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma } from '@prisma/client';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { CancelTransferUseCase } from '../src/application/transfer/cancel-transfer.use-case';
import { CreateTransferUseCase } from '../src/application/transfer/create-transfer.use-case';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../src/domain/stock/quantity';
import type { StockTransfer } from '../src/domain/transfer/stock-transfer';
import { TransferInvalidTransitionError } from '../src/domain/transfer/transfer.errors';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';
import { PrismaStockTransferRepository } from '../src/infrastructure/transfer/prisma-stock-transfer.repository';

describe('transfer dispatch and receive (integration)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaStockTransferRepository(prisma);
  const createTransfer = new CreateTransferUseCase(repository);
  const cancelTransfer = new CancelTransferUseCase(repository);
  const adjust = new RecordAdjustmentUseCase(
    new PrismaStockLedgerRepository(prisma),
  );
  const runId = `tdr-${Date.now()}`;

  let creatorId = '';
  let dispatcherId = '';
  let fromWarehouseId = '';
  let toWarehouseId = '';
  let categoryId = '';

  let happyProductA = '';
  let happyBinA = '';
  let happyProductB = '';
  let happyBinB = '';
  let destBin = '';

  let reservedProduct = '';
  let reservedBin = '';

  let emptyProduct = '';
  let emptyBin = '';

  let shortProductA = '';
  let shortBinA = '';
  let shortProductB = '';
  let shortBinB = '';

  let inactiveProduct = '';
  let inactiveProductBin = '';

  let closedBinProduct = '';
  let closedBin = '';

  let repeatProduct = '';
  let repeatBin = '';

  let receiveProduct = '';
  let receiveSource = '';
  let receiveDest = '';

  let closedDestProduct = '';
  let closedDestSource = '';
  let closedDest = '';

  let sameProduct = '';
  let sameFrom = '';
  let sameTo = '';

  let quietProduct = '';
  let quietSource = '';
  let quietDest = '';

  let againProduct = '';
  let againSource = '';
  let againDest = '';

  let opsProduct = '';
  let opsSource = '';
  let opsDest = '';

  beforeAll(async () => {
    await prisma.$connect();
    const creator = await prisma.user.create({
      data: {
        email: `${runId}-creator@transfer.test`,
        passwordHash: 'unused-for-dispatch-test',
        fullName: 'Transfer Creator',
        role: 'Manager',
        isActive: true,
      },
    });
    creatorId = creator.id;
    const dispatcher = await prisma.user.create({
      data: {
        email: `${runId}-dispatcher@transfer.test`,
        passwordHash: 'unused-for-dispatch-test',
        fullName: 'Transfer Dispatcher',
        role: 'Staff',
        isActive: true,
      },
    });
    dispatcherId = dispatcher.id;

    const fromWarehouse = await prisma.warehouse.create({
      data: { code: `WF-${runId}`.slice(0, 32), name: 'Dispatch source' },
    });
    fromWarehouseId = fromWarehouse.id;
    const toWarehouse = await prisma.warehouse.create({
      data: { code: `WT-${runId}`.slice(0, 32), name: 'Dispatch destination' },
    });
    toWarehouseId = toWarehouse.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Dispatch category' },
    });
    categoryId = category.id;

    happyProductA = await product('a');
    happyBinA = await bin(fromWarehouseId, 'A1');
    happyProductB = await product('b');
    happyBinB = await bin(fromWarehouseId, 'A2');
    destBin = await bin(toWarehouseId, 'B1');
    await balance(happyProductA, happyBinA, '10.0000', '0.0000');
    await balance(happyProductB, happyBinB, '5.0000', '0.0000');

    reservedProduct = await product('r');
    reservedBin = await bin(fromWarehouseId, 'R1');
    await balance(reservedProduct, reservedBin, '10.0000', '8.0000');
    await reserveForSalesOrder(reservedProduct, reservedBin, '8.0000');

    emptyProduct = await product('e');
    emptyBin = await bin(fromWarehouseId, 'E1');

    shortProductA = await product('s1');
    shortBinA = await bin(fromWarehouseId, 'S1');
    shortProductB = await product('s2');
    shortBinB = await bin(fromWarehouseId, 'S2');
    await balance(shortProductA, shortBinA, '10.0000', '0.0000');
    await balance(shortProductB, shortBinB, '1.0000', '0.0000');

    inactiveProduct = await product('i');
    inactiveProductBin = await bin(fromWarehouseId, 'I1');
    await balance(inactiveProduct, inactiveProductBin, '10.0000', '0.0000');

    closedBinProduct = await product('c');
    closedBin = await bin(fromWarehouseId, 'C1');
    await balance(closedBinProduct, closedBin, '10.0000', '0.0000');

    repeatProduct = await product('p');
    repeatBin = await bin(fromWarehouseId, 'P1');
    await balance(repeatProduct, repeatBin, '4.0000', '0.0000');

    receiveProduct = await product('v');
    receiveSource = await bin(fromWarehouseId, 'V1');
    receiveDest = await bin(toWarehouseId, 'V2');
    await adjust.execute({
      productId: receiveProduct,
      locationId: receiveSource,
      quantityDelta: '6.0000',
      reasonCode: 'FOUND',
      actor: { userId: creatorId, role: Role.Staff },
      idempotencyKey: `${runId}-open-receive`,
    });

    closedDestProduct = await product('d');
    closedDestSource = await bin(fromWarehouseId, 'D1');
    closedDest = await bin(toWarehouseId, 'D2');
    await balance(closedDestProduct, closedDestSource, '3.0000', '0.0000');

    sameProduct = await product('w');
    sameFrom = await bin(fromWarehouseId, 'W1');
    sameTo = await bin(fromWarehouseId, 'W2');
    await balance(sameProduct, sameFrom, '9.0000', '0.0000');

    quietProduct = await product('q');
    quietSource = await bin(fromWarehouseId, 'Q1');
    quietDest = await bin(toWarehouseId, 'Q2');
    await balance(quietProduct, quietSource, '2.0000', '0.0000');

    againProduct = await product('g');
    againSource = await bin(fromWarehouseId, 'G1');
    againDest = await bin(toWarehouseId, 'G2');
    await balance(againProduct, againSource, '2.0000', '0.0000');

    opsProduct = await product('o');
    opsSource = await bin(fromWarehouseId, 'O1');
    opsDest = await bin(toWarehouseId, 'O2');
    await balance(opsProduct, opsSource, '4.0000', '0.0000');
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('posts one TRANSFER_OUT per line and leaves reserved untouched', async () => {
    const draft = await draftTransfer('happy', [
      line(happyProductA, happyBinA, '4.0000'),
      line(happyProductB, happyBinB, '1.5000'),
    ]);

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result?.ok).toBe(true);
    if (!result?.ok) {
      return;
    }
    expect(result.transfer.status).toBe('IN_TRANSIT');
    expect(result.transfer.dispatchedByUserId).toBe(dispatcherId);
    expect(result.transfer.dispatchedAt).toEqual(expect.any(Date));
    await expectOut(draft.lines[0].id, happyProductA, happyBinA, '-4.0000');
    await expectOut(draft.lines[1].id, happyProductB, happyBinB, '-1.5000');
    await expectBalance(happyProductA, happyBinA, '6.0000', '0.0000');
    await expectBalance(happyProductB, happyBinB, '3.5000', '0.0000');
  });

  it('rejects dispatch when a sales order reservation leaves available short', async () => {
    const draft = await draftTransfer('reserved', [
      line(reservedProduct, reservedBin, '3.0000'),
    ]);

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result).toEqual({ ok: false, reason: 'insufficient' });
    await expectNothingPosted(draft, [
      {
        productId: reservedProduct,
        locationId: reservedBin,
        onHand: '10.0000',
        reserved: '8.0000',
      },
    ]);
  });

  it('rejects dispatch when the source bin has no balance row', async () => {
    const draft = await draftTransfer('empty', [
      line(emptyProduct, emptyBin, '1.0000'),
    ]);

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result).toEqual({ ok: false, reason: 'insufficient' });
    await expectNothingPosted(draft, [
      {
        productId: emptyProduct,
        locationId: emptyBin,
        onHand: null,
        reserved: null,
      },
    ]);
  });

  it('rejects the whole transfer when a later line is short', async () => {
    const draft = await draftTransfer('short', [
      line(shortProductA, shortBinA, '2.0000'),
      line(shortProductB, shortBinB, '5.0000'),
    ]);

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result).toEqual({ ok: false, reason: 'insufficient' });
    await expectNothingPosted(draft, [
      {
        productId: shortProductA,
        locationId: shortBinA,
        onHand: '10.0000',
        reserved: '0.0000',
      },
      {
        productId: shortProductB,
        locationId: shortBinB,
        onHand: '1.0000',
        reserved: '0.0000',
      },
    ]);
  });

  it('rejects dispatch of a product deactivated after the draft was created', async () => {
    const draft = await draftTransfer('inactive-product', [
      line(inactiveProduct, inactiveProductBin, '1.0000'),
    ]);
    await prisma.product.update({
      where: { id: inactiveProduct },
      data: { isActive: false },
    });

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result).toEqual({ ok: false, reason: 'product_inactive' });
    await expectNothingPosted(draft, [
      {
        productId: inactiveProduct,
        locationId: inactiveProductBin,
        onHand: '10.0000',
        reserved: '0.0000',
      },
    ]);
  });

  it('rejects dispatch from a bin deactivated after the draft was created', async () => {
    const draft = await draftTransfer('inactive-bin', [
      line(closedBinProduct, closedBin, '1.0000'),
    ]);
    await prisma.location.update({
      where: { id: closedBin },
      data: { isActive: false },
    });

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result).toEqual({ ok: false, reason: 'location_inactive' });
    await expectNothingPosted(draft, [
      {
        productId: closedBinProduct,
        locationId: closedBin,
        onHand: '10.0000',
        reserved: '0.0000',
      },
    ]);
  });

  it('returns null on a second dispatch and does not post another movement', async () => {
    const draft = await draftTransfer('repeat', [
      line(repeatProduct, repeatBin, '1.0000'),
    ]);

    const first = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });
    const second = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(first && first.ok ? first.transfer.status : null).toBe('IN_TRANSIT');
    expect(second).toBeNull();
    const movements = await prisma.stockMovement.count({
      where: { stockTransferLineId: draft.lines[0].id },
    });
    expect(movements).toBe(1);
    await expectBalance(repeatProduct, repeatBin, '3.0000', '0.0000');
  });

  it('receives into a new bin and keeps the ledger and in-transit view consistent', async () => {
    const draft = await draftTransfer('receive', [
      line(receiveProduct, receiveSource, '2.0000', receiveDest),
    ]);
    expect(await inTransitQty(receiveProduct, receiveDest)).toEqual([]);
    expect(await companyTotal(receiveProduct)).toBe('6.0000');
    await expectLineMovements(draft.lines[0].id, 'DRAFT');

    const dispatched = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });
    expect(dispatched?.ok).toBe(true);
    expect(await inTransitQty(receiveProduct, receiveDest)).toEqual(['2.0000']);
    expect(await companyTotal(receiveProduct)).toBe('6.0000');
    await expectLedger(receiveProduct, receiveSource);
    await expectLineMovements(draft.lines[0].id, 'IN_TRANSIT');

    const received = await repository.receiveIfInTransit(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(received?.status).toBe('RECEIVED');
    expect(received?.receivedByUserId).toBe(dispatcherId);
    expect(received?.receivedAt).toEqual(expect.any(Date));
    await expectIn(draft.lines[0].id, receiveProduct, receiveDest, '2.0000');
    await expectBalance(receiveProduct, receiveDest, '2.0000', '0.0000');
    await expectBalance(receiveProduct, receiveSource, '4.0000', '0.0000');
    expect(await inTransitQty(receiveProduct, receiveDest)).toEqual([]);
    expect(await companyTotal(receiveProduct)).toBe('6.0000');
    await expectLedger(receiveProduct, receiveSource);
    await expectLedger(receiveProduct, receiveDest);
    await expectLineMovements(draft.lines[0].id, 'RECEIVED');
  });

  it('receives into a destination bin deactivated while the stock was in transit', async () => {
    const draft = await draftTransfer('closed-dest', [
      line(closedDestProduct, closedDestSource, '3.0000', closedDest),
    ]);
    await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });
    await prisma.location.update({
      where: { id: closedDest },
      data: { isActive: false },
    });

    const received = await repository.receiveIfInTransit(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(received?.status).toBe('RECEIVED');
    await expectBalance(closedDestProduct, closedDest, '3.0000', '0.0000');
  });

  it('returns null on a second receive and does not post another movement', async () => {
    const draft = await draftTransfer('again', [
      line(againProduct, againSource, '1.0000', againDest),
    ]);
    await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    const first = await repository.receiveIfInTransit(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });
    const second = await repository.receiveIfInTransit(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(first?.status).toBe('RECEIVED');
    expect(second).toBeNull();
    const inbound = await prisma.stockMovement.count({
      where: { stockTransferLineId: draft.lines[0].id, type: 'TRANSFER_IN' },
    });
    expect(inbound).toBe(1);
  });

  it('rejects cancel after dispatch and leaves the outbound movement in place', async () => {
    const draft = await draftTransfer('no-cancel', [
      line(receiveProduct, receiveSource, '1.0000', receiveDest),
    ]);
    await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    await expect(
      cancelTransfer.execute(draft.id, {
        userId: dispatcherId,
        role: Role.Staff,
      }),
    ).rejects.toBeInstanceOf(TransferInvalidTransitionError);
    const current = await repository.findById(draft.id);
    expect(current?.status).toBe('IN_TRANSIT');
    await expectLineMovements(draft.lines[0].id, 'IN_TRANSIT');
  });

  it('moves stock between bins in the same warehouse without changing the total', async () => {
    const draft = await draftTransfer(
      'same',
      [
        {
          productId: sameProduct,
          fromLocationId: sameFrom,
          toLocationId: sameTo,
          quantity: '4.0000',
        },
      ],
      { fromWarehouseId, toWarehouseId: fromWarehouseId },
    );
    expect(await companyTotal(sameProduct)).toBe('9.0000');

    await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });
    expect(await companyTotal(sameProduct)).toBe('9.0000');
    const received = await repository.receiveIfInTransit(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(received?.status).toBe('RECEIVED');
    await expectBalance(sameProduct, sameFrom, '5.0000', '0.0000');
    await expectBalance(sameProduct, sameTo, '4.0000', '0.0000');
    expect(await companyTotal(sameProduct)).toBe('9.0000');
  });

  it('keeps DRAFT and CANCELLED transfers out of the in-transit view', async () => {
    const draft = await draftTransfer('quiet', [
      line(quietProduct, quietSource, '1.0000', quietDest),
    ]);
    expect(await inTransitQty(quietProduct, quietDest)).toEqual([]);

    await cancelTransfer.execute(draft.id, {
      userId: creatorId,
      role: Role.Staff,
    });

    expect(await inTransitQty(quietProduct, quietDest)).toEqual([]);
    await expectLineMovements(draft.lines[0].id, 'CANCELLED');
  });

  it('lists inactive in-transit stock before receive and on-hand stock after', async () => {
    const sql = readFileSync(
      join(__dirname, '../prisma/sql/ops-inactive-stock.sql'),
      'utf8',
    );
    const draft = await draftTransfer('ops', [
      line(opsProduct, opsSource, '4.0000', opsDest),
    ]);
    await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });
    await prisma.location.update({
      where: { id: opsDest },
      data: { isActive: false },
    });

    const before = await opsRows(sql, opsProduct, opsDest);
    expect(before.map((row) => row.source)).toEqual(['IN_TRANSIT']);

    await repository.receiveIfInTransit(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    const after = await opsRows(sql, opsProduct, opsDest);
    expect(after.map((row) => row.source)).toEqual(['ON_HAND']);
    expect(after[0].quantity.toFixed(4)).toBe('4.0000');
  });

  it('dispatches when the quantity equals available stock', async () => {
    const productId = await product('eq');
    const source = await bin(fromWarehouseId, 'EQ');
    const dest = await bin(toWarehouseId, 'ED');
    await balance(productId, source, '5.0000', '2.0000');
    const draft = await draftTransfer('exact', [
      line(productId, source, '3.0000', dest),
    ]);

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result?.ok).toBe(true);
    await expectBalance(productId, source, '2.0000', '2.0000');
  });

  it('rejects dispatch when the quantity is just above available stock', async () => {
    const productId = await product('ov');
    const source = await bin(fromWarehouseId, 'OV');
    await balance(productId, source, '5.0000', '2.0000');
    const draft = await draftTransfer('over', [
      line(productId, source, '3.0001'),
    ]);

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result).toEqual({ ok: false, reason: 'insufficient' });
    await expectNothingPosted(draft, [
      {
        productId,
        locationId: source,
        onHand: '5.0000',
        reserved: '2.0000',
      },
    ]);
  });

  it('returns null when dispatching a cancelled transfer', async () => {
    const productId = await product('cx');
    const source = await bin(fromWarehouseId, 'CX');
    await balance(productId, source, '4.0000', '0.0000');
    const draft = await draftTransfer('cancelled', [
      line(productId, source, '1.0000'),
    ]);
    await repository.cancelIfDraft(draft.id, {
      userId: creatorId,
      role: Role.Staff,
    });

    const result = await repository.dispatchIfDraft(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result).toBeNull();
    const current = await repository.findById(draft.id);
    expect(current?.status).toBe('CANCELLED');
    const movements = await prisma.stockMovement.count({
      where: { stockTransferLineId: draft.lines[0].id },
    });
    expect(movements).toBe(0);
    await expectBalance(productId, source, '4.0000', '0.0000');
  });

  it('returns null when receiving a draft and posts nothing', async () => {
    const draft = await draftTransfer('still-draft', [
      line(quietProduct, quietSource, '1.0000', quietDest),
    ]);

    const result = await repository.receiveIfInTransit(draft.id, {
      userId: dispatcherId,
      role: Role.Staff,
    });

    expect(result).toBeNull();
    await expectNothingPosted(draft, [
      {
        productId: quietProduct,
        locationId: quietSource,
        onHand: '2.0000',
        reserved: '0.0000',
      },
    ]);
  });

  async function product(suffix: string): Promise<string> {
    const row = await prisma.product.create({
      data: {
        sku: `SKU-${runId}-${suffix}`.slice(0, 32),
        name: `Dispatch ${suffix}`,
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    return row.id;
  }

  async function bin(warehouseId: string, suffix: string): Promise<string> {
    const row = await prisma.location.create({
      data: {
        warehouseId,
        code: `${suffix}-${runId}`.slice(0, 32),
        name: `Bin ${suffix}`,
      },
    });
    return row.id;
  }

  async function balance(
    productId: string,
    locationId: string,
    onHand: string,
    reserved: string,
  ): Promise<void> {
    await prisma.stockBalance.create({
      data: {
        productId,
        locationId,
        onHand: new Prisma.Decimal(onHand),
        reserved: new Prisma.Decimal(reserved),
      },
    });
  }

  async function reserveForSalesOrder(
    productId: string,
    locationId: string,
    quantity: string,
  ): Promise<void> {
    const customer = await prisma.customer.create({
      data: { code: `CUS-${runId}`.slice(0, 32), name: 'Dispatch hold' },
    });
    const order = await prisma.salesOrder.create({
      data: {
        number: `SO-${runId}`,
        customerId: customer.id,
        warehouseId: fromWarehouseId,
        status: 'ALLOCATED',
        createdByUserId: creatorId,
        idempotencyKey: `${runId}-so`,
        lines: {
          create: {
            lineNumber: 1,
            productId,
            orderedQty: new Prisma.Decimal(quantity),
          },
        },
      },
      include: { lines: true },
    });
    await prisma.stockAllocation.create({
      data: {
        salesOrderId: order.id,
        salesOrderLineId: order.lines[0].id,
        productId,
        locationId,
        quantity: new Prisma.Decimal(quantity),
        status: 'ACTIVE',
        createdByUserId: creatorId,
      },
    });
  }

  function line(
    productId: string,
    fromLocationId: string,
    quantity: string,
    toLocationId = destBin,
  ) {
    return { productId, fromLocationId, toLocationId, quantity };
  }

  async function draftTransfer(
    key: string,
    lines: Array<{
      productId: string;
      fromLocationId: string;
      toLocationId: string;
      quantity: string;
    }>,
    warehouses?: { fromWarehouseId: string; toWarehouseId: string },
  ): Promise<StockTransfer> {
    const created = await createTransfer.execute({
      fromWarehouseId: warehouses?.fromWarehouseId ?? fromWarehouseId,
      toWarehouseId: warehouses?.toWarehouseId ?? toWarehouseId,
      lines,
      actor: { userId: creatorId, role: Role.Staff },
      idempotencyKey: `${runId}-${key}`,
    });
    return created.transfer;
  }

  async function expectOut(
    lineId: string,
    productId: string,
    locationId: string,
    quantityDelta: string,
  ): Promise<void> {
    const rows = await prisma.stockMovement.findMany({
      where: { stockTransferLineId: lineId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        productId,
        locationId,
        type: 'TRANSFER_OUT',
        createdByUserId: dispatcherId,
        idempotencyKey: `transfer-out:${lineId}`,
        stockTransferLineId: lineId,
      }),
    );
    expect(rows[0].quantityDelta.toFixed(4)).toBe(quantityDelta);
  }

  async function expectIn(
    lineId: string,
    productId: string,
    locationId: string,
    quantityDelta: string,
  ): Promise<void> {
    const row = await prisma.stockMovement.findFirst({
      where: { stockTransferLineId: lineId, type: 'TRANSFER_IN' },
    });
    expect(row?.productId).toBe(productId);
    expect(row?.locationId).toBe(locationId);
    expect(row?.createdByUserId).toBe(dispatcherId);
    expect(row?.idempotencyKey).toBe(`transfer-in:${lineId}`);
    expect(row?.stockTransferLineId).toBe(lineId);
    expect(row?.quantityDelta.toFixed(4)).toBe(quantityDelta);
  }

  async function expectLineMovements(
    lineId: string,
    status: StockTransfer['status'],
  ): Promise<void> {
    const rows = await prisma.stockMovement.findMany({
      where: { stockTransferLineId: lineId },
    });
    if (status === 'DRAFT' || status === 'CANCELLED') {
      expect(rows).toHaveLength(0);
      return;
    }
    const outbound = rows.find((row) => row.type === 'TRANSFER_OUT');
    expect(outbound).toBeDefined();
    if (status === 'IN_TRANSIT') {
      expect(rows).toHaveLength(1);
      return;
    }
    const inbound = rows.find((row) => row.type === 'TRANSFER_IN');
    expect(rows).toHaveLength(2);
    expect(inbound?.quantityDelta.toFixed(4)).toBe(
      outbound?.quantityDelta.negated().toFixed(4),
    );
  }

  async function expectLedger(
    productId: string,
    locationId: string,
  ): Promise<void> {
    const movements = await prisma.stockMovement.findMany({
      where: { productId, locationId },
    });
    const sum = movements.reduce(
      (total, row) =>
        total + parseDecimalStringToScaled(row.quantityDelta.toFixed(4)),
      0n,
    );
    const row = await prisma.stockBalance.findUnique({
      where: { productId_locationId: { productId, locationId } },
    });
    expect(row?.onHand.toFixed(4) ?? '0.0000').toBe(
      formatScaledToDecimalString(sum),
    );
  }

  async function inTransitQty(
    productId: string,
    locationId: string,
  ): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ quantity: Prisma.Decimal }>>`
      SELECT quantity
      FROM stock_in_transit
      WHERE product_id = ${productId}
        AND to_location_id = ${locationId}
    `;
    return rows.map((row) => row.quantity.toFixed(4));
  }

  async function companyTotal(productId: string): Promise<string> {
    const balances = await prisma.stockBalance.findMany({
      where: { productId },
    });
    const onHand = balances.reduce(
      (total, row) => total + parseDecimalStringToScaled(row.onHand.toFixed(4)),
      0n,
    );
    const inTransit = await prisma.$queryRaw<
      Array<{ quantity: Prisma.Decimal }>
    >`
      SELECT COALESCE(SUM(quantity), 0) AS quantity
      FROM stock_in_transit
      WHERE product_id = ${productId}
    `;
    const transit = parseDecimalStringToScaled(
      inTransit[0].quantity.toFixed(4),
    );
    return formatScaledToDecimalString(onHand + transit);
  }

  async function opsRows(sql: string, productId: string, locationId: string) {
    const rows = await prisma.$queryRawUnsafe<
      Array<{
        source: string;
        product_id: string;
        location_id: string;
        quantity: Prisma.Decimal;
      }>
    >(sql);
    return rows
      .filter(
        (row) => row.product_id === productId && row.location_id === locationId,
      )
      .map((row) => ({
        source: row.source,
        quantity: new Prisma.Decimal(row.quantity),
      }));
  }

  async function expectBalance(
    productId: string,
    locationId: string,
    onHand: string,
    reserved: string,
  ): Promise<void> {
    const row = await prisma.stockBalance.findUnique({
      where: { productId_locationId: { productId, locationId } },
    });
    expect(row?.onHand.toFixed(4)).toBe(onHand);
    expect(row?.reserved.toFixed(4)).toBe(reserved);
  }

  async function expectNothingPosted(
    draft: StockTransfer,
    balances: Array<{
      productId: string;
      locationId: string;
      onHand: string | null;
      reserved: string | null;
    }>,
  ): Promise<void> {
    const current = await repository.findById(draft.id);
    expect(current?.status).toBe('DRAFT');
    const movements = await prisma.stockMovement.count({
      where: { stockTransferLineId: { in: draft.lines.map((row) => row.id) } },
    });
    expect(movements).toBe(0);
    for (const expected of balances) {
      const row = await prisma.stockBalance.findUnique({
        where: {
          productId_locationId: {
            productId: expected.productId,
            locationId: expected.locationId,
          },
        },
      });
      if (expected.onHand === null) {
        expect(row).toBeNull();
        continue;
      }
      expect(row?.onHand.toFixed(4)).toBe(expected.onHand);
      expect(row?.reserved.toFixed(4)).toBe(expected.reserved);
    }
  }
});
