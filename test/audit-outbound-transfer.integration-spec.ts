import { Prisma } from '@prisma/client';
import type { AuditActor } from '../src/application/audit/audit-entry';
import { AllocateSalesOrderUseCase } from '../src/application/outbound/allocate-sales-order.use-case';
import { CancelSalesOrderUseCase } from '../src/application/outbound/cancel-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../src/application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../src/application/outbound/create-sales-order.use-case';
import { PickSalesOrderUseCase } from '../src/application/outbound/pick-sales-order.use-case';
import { ShipSalesOrderUseCase } from '../src/application/outbound/ship-sales-order.use-case';
import { CancelTransferUseCase } from '../src/application/transfer/cancel-transfer.use-case';
import { CreateTransferUseCase } from '../src/application/transfer/create-transfer.use-case';
import { DispatchTransferUseCase } from '../src/application/transfer/dispatch-transfer.use-case';
import { ReceiveTransferUseCase } from '../src/application/transfer/receive-transfer.use-case';
import { Role } from '../src/domain/auth/role';
import {
  CustomerInactiveError,
  OutboundInsufficientStockError,
  OutboundInvalidTransitionError,
  SalesOrderNotFoundError,
} from '../src/domain/outbound/outbound.errors';
import {
  TransferInsufficientStockError,
  TransferInvalidTransitionError,
  TransferNotFoundError,
} from '../src/domain/transfer/transfer.errors';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { requestContext } from '../src/infrastructure/observability/request-context';
import { PrismaSalesOrderRepository } from '../src/infrastructure/outbound/prisma-sales-order.repository';
import { PrismaStockTransferRepository } from '../src/infrastructure/transfer/prisma-stock-transfer.repository';

describe('audit outbound and transfer documents (integration)', () => {
  const prisma = new PrismaService();
  const salesOrders = new PrismaSalesOrderRepository(prisma);
  const transfers = new PrismaStockTransferRepository(prisma);
  const createSalesOrder = new CreateSalesOrderUseCase(salesOrders);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(salesOrders);
  const allocateSalesOrder = new AllocateSalesOrderUseCase(salesOrders);
  const pickSalesOrder = new PickSalesOrderUseCase(salesOrders);
  const shipSalesOrder = new ShipSalesOrderUseCase(salesOrders);
  const cancelSalesOrder = new CancelSalesOrderUseCase(salesOrders);
  const createTransfer = new CreateTransferUseCase(transfers);
  const dispatchTransfer = new DispatchTransferUseCase(transfers);
  const receiveTransfer = new ReceiveTransferUseCase(transfers);
  const cancelTransfer = new CancelTransferUseCase(transfers);

  const runId = `audit-out-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Staff };

  let customerId = '';
  let inactiveCustomerId = '';
  let warehouseId = '';
  let otherWarehouseId = '';
  let productId = '';
  let emptyProductId = '';
  let binA = '';
  let binB = '';
  let binCancel = '';
  let sourceBinId = '';
  let destBinId = '';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@audit-outbound.test`,
        passwordHash: 'unused-for-audit-outbound-test',
        fullName: 'Audit Outbound Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    actor.userId = user.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Audit Outbound' },
    });
    const customer = await prisma.customer.create({
      data: { code: `CUS-${runId}`.slice(0, 32), name: 'Audit Customer' },
    });
    customerId = customer.id;
    const inactiveCustomer = await prisma.customer.create({
      data: {
        code: `CXI-${runId}`.slice(0, 32),
        name: 'Inactive Customer',
        isActive: false,
      },
    });
    inactiveCustomerId = inactiveCustomer.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Ship From' },
    });
    warehouseId = warehouse.id;
    const other = await prisma.warehouse.create({
      data: { code: `WH2-${runId}`.slice(0, 32), name: 'Ship To' },
    });
    otherWarehouseId = other.id;
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'Audit Outbound Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
    const emptyProduct = await prisma.product.create({
      data: {
        sku: `EMP-${runId}`.slice(0, 32),
        name: 'Empty Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    emptyProductId = emptyProduct.id;
    binA = await location(warehouseId, 'A-01', 'First');
    binB = await location(warehouseId, 'A-02', 'Second');
    binCancel = await location(warehouseId, 'C-01', 'Cancel');
    sourceBinId = await location(warehouseId, 'SRC', 'Source');
    destBinId = await location(otherWarehouseId, 'DST', 'Destination');
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('writes one row for create, confirm, allocate, pick, and ship', async () => {
    await setBalance(binA, '2', '0');
    await setBalance(binB, '5', '0');
    const created = await requestContext.run({ requestId: `${runId}-so` }, () =>
      createSalesOrder.execute({
        customerId,
        warehouseId,
        lines: [{ productId, orderedQty: '4' }],
        actor,
        idempotencyKey: `${runId}-so`,
      }),
    );
    expect(await audits(created.order.id, 'SALES_ORDER_CREATED')).toEqual([
      expect.objectContaining({
        entityType: 'SALES_ORDER',
        requestId: `${runId}-so`,
        before: null,
        metadata: null,
        after: {
          number: created.order.number,
          customerId,
          warehouseId,
          status: 'DRAFT',
          requestedShipAt: null,
          lineCount: 1,
        },
      }),
    ]);
    const replay = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '4' }],
      actor,
      idempotencyKey: `${runId}-so`,
    });
    expect(replay.replayed).toBe(true);
    expect(await audits(created.order.id, 'SALES_ORDER_CREATED')).toHaveLength(
      1,
    );

    await confirmSalesOrder.execute(created.order.id, actor);
    expect(await audits(created.order.id, 'SALES_ORDER_CONFIRMED')).toEqual([
      expect.objectContaining({
        before: { status: 'DRAFT' },
        after: { status: 'CONFIRMED' },
        metadata: null,
      }),
    ]);

    await allocateSalesOrder.execute(created.order.id, actor);
    const allocated = await audits(created.order.id, 'SALES_ORDER_ALLOCATED');
    expect(allocated).toHaveLength(1);
    expect(allocated[0].before).toEqual({ status: 'CONFIRMED' });
    expect(allocated[0].after).toEqual({ status: 'ALLOCATED' });
    expect(effects(allocated[0].metadata).movementIds).toEqual([]);
    expect(effects(allocated[0].metadata).balances.sort(byBin)).toEqual(
      [
        effect(binA, '2.0000', '0.0000', '2.0000', '2.0000'),
        effect(binB, '5.0000', '0.0000', '5.0000', '2.0000'),
      ].sort(byBin),
    );

    await pickSalesOrder.execute(created.order.id, actor);
    expect(await audits(created.order.id, 'SALES_ORDER_PICKED')).toEqual([
      expect.objectContaining({
        before: { status: 'ALLOCATED' },
        after: { status: 'PICKED' },
        metadata: null,
      }),
    ]);

    await shipSalesOrder.execute(created.order.id, actor);
    const shipped = await audits(created.order.id, 'SALES_ORDER_SHIPPED');
    expect(shipped).toHaveLength(1);
    expect(shipped[0].before).toEqual({ status: 'PICKED' });
    expect(shipped[0].after).toEqual({ status: 'SHIPPED' });
    const shippedEffects = effects(shipped[0].metadata);
    expect(shippedEffects.balances.sort(byBin)).toEqual(
      [
        effect(binA, '2.0000', '2.0000', '0.0000', '0.0000'),
        effect(binB, '5.0000', '2.0000', '3.0000', '0.0000'),
      ].sort(byBin),
    );
    const movements = await prisma.stockMovement.findMany({
      where: { id: { in: shippedEffects.movementIds } },
    });
    const movementByBin = new Map(
      movements.map((movement) => [movement.locationId, movement.id]),
    );
    expect(shippedEffects.movementIds).toEqual([
      movementByBin.get(binA),
      movementByBin.get(binB),
    ]);
    expect(movements.map((movement) => movement.type)).toEqual([
      'ISSUE',
      'ISSUE',
    ]);
  });

  it('writes cancel metadata only when reserved stock is released', async () => {
    const draft = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '1' }],
      actor,
      idempotencyKey: `${runId}-cancel-draft`,
    });
    await cancelSalesOrder.execute(draft.order.id, actor);
    expect(await audits(draft.order.id, 'SALES_ORDER_CANCELLED')).toEqual([
      expect.objectContaining({
        before: { status: 'DRAFT' },
        after: { status: 'CANCELLED' },
        metadata: null,
      }),
    ]);

    await setBalance(binA, '0', '0');
    await setBalance(binB, '0', '0');
    await setBalance(binCancel, '5', '0');
    const confirmed = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '2' }],
      actor,
      idempotencyKey: `${runId}-cancel-allocated`,
    });
    await confirmSalesOrder.execute(confirmed.order.id, actor);
    await allocateSalesOrder.execute(confirmed.order.id, actor);
    await cancelSalesOrder.execute(confirmed.order.id, actor);
    const rows = await audits(confirmed.order.id, 'SALES_ORDER_CANCELLED');
    expect(rows).toHaveLength(1);
    expect(rows[0].before).toEqual({ status: 'ALLOCATED' });
    expect(rows[0].after).toEqual({ status: 'CANCELLED' });
    expect(effects(rows[0].metadata)).toEqual({
      balances: [effect(binCancel, '5.0000', '2.0000', '5.0000', '0.0000')],
      movementIds: [],
    });
  });

  it('writes no stock metadata when a confirmed order is cancelled', async () => {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId, orderedQty: '1' }],
      actor,
      idempotencyKey: `${runId}-cancel-confirmed`,
    });
    await confirmSalesOrder.execute(created.order.id, actor);
    await cancelSalesOrder.execute(created.order.id, actor);

    expect(await audits(created.order.id, 'SALES_ORDER_CANCELLED')).toEqual([
      expect.objectContaining({
        before: { status: 'CONFIRMED' },
        after: { status: 'CANCELLED' },
        metadata: null,
      }),
    ]);
  });

  it('writes no sales-order audit row when the write is rejected', async () => {
    const before = await prisma.auditLog.count({
      where: { actorUserId: actor.userId, action: 'SALES_ORDER_CREATED' },
    });
    await expect(
      createSalesOrder.execute({
        customerId: inactiveCustomerId,
        warehouseId,
        lines: [{ productId, orderedQty: '1' }],
        actor,
        idempotencyKey: `${runId}-inactive-customer`,
      }),
    ).rejects.toBeInstanceOf(CustomerInactiveError);

    const empty = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId: emptyProductId, orderedQty: '1' }],
      actor,
      idempotencyKey: `${runId}-short`,
    });
    await confirmSalesOrder.execute(empty.order.id, actor);
    await expect(
      allocateSalesOrder.execute(empty.order.id, actor),
    ).rejects.toBeInstanceOf(OutboundInsufficientStockError);
    await expect(
      pickSalesOrder.execute(empty.order.id, actor),
    ).rejects.toBeInstanceOf(OutboundInvalidTransitionError);
    await expect(
      allocateSalesOrder.execute(`${runId}-missing`, actor),
    ).rejects.toBeInstanceOf(SalesOrderNotFoundError);

    expect(await audits(empty.order.id, 'SALES_ORDER_ALLOCATED')).toHaveLength(
      0,
    );
    expect(await audits(empty.order.id, 'SALES_ORDER_PICKED')).toHaveLength(0);
    expect(
      await prisma.auditLog.count({
        where: { entityId: `${runId}-missing` },
      }),
    ).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: { actorUserId: actor.userId, action: 'SALES_ORDER_CREATED' },
      }),
    ).toBe(before + 1);
  });

  it('writes one row for transfer create, dispatch, and receive', async () => {
    await setBalance(sourceBinId, '8', '0');
    await prisma.stockBalance.deleteMany({
      where: { productId, locationId: destBinId },
    });
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: otherWarehouseId,
      note: 'restock',
      lines: [
        {
          productId,
          fromLocationId: sourceBinId,
          toLocationId: destBinId,
          quantity: '3',
        },
      ],
      actor,
      idempotencyKey: `${runId}-tr`,
    });
    expect(await audits(created.transfer.id, 'STOCK_TRANSFER_CREATED')).toEqual(
      [
        expect.objectContaining({
          entityType: 'STOCK_TRANSFER',
          before: null,
          metadata: null,
          after: {
            number: created.transfer.number,
            fromWarehouseId: warehouseId,
            toWarehouseId: otherWarehouseId,
            status: 'DRAFT',
            note: 'restock',
            lineCount: 1,
          },
        }),
      ],
    );
    const replay = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: otherWarehouseId,
      note: 'restock',
      lines: [
        {
          productId,
          fromLocationId: sourceBinId,
          toLocationId: destBinId,
          quantity: '3',
        },
      ],
      actor,
      idempotencyKey: `${runId}-tr`,
    });
    expect(replay.replayed).toBe(true);
    expect(
      await audits(created.transfer.id, 'STOCK_TRANSFER_CREATED'),
    ).toHaveLength(1);

    await requestContext.run({ requestId: `${runId}-dispatch` }, () =>
      dispatchTransfer.execute(created.transfer.id, actor),
    );
    const stored = await prisma.stockTransfer.findUniqueOrThrow({
      where: { id: created.transfer.id },
    });
    const dispatched = await audits(
      created.transfer.id,
      'STOCK_TRANSFER_DISPATCHED',
    );
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].requestId).toBe(`${runId}-dispatch`);
    expect(dispatched[0].before).toEqual({
      status: 'DRAFT',
      dispatchedByUserId: null,
      dispatchedAt: null,
    });
    expect(dispatched[0].after).toEqual({
      status: 'IN_TRANSIT',
      dispatchedByUserId: actor.userId,
      dispatchedAt: stored.dispatchedAt?.toISOString(),
    });
    expect(effects(dispatched[0].metadata).balances).toEqual([
      effect(sourceBinId, '8.0000', '0.0000', '5.0000', '0.0000'),
    ]);
    expect(effects(dispatched[0].metadata).movementIds).toHaveLength(1);

    await receiveTransfer.execute(created.transfer.id, actor);
    const receivedRow = await prisma.stockTransfer.findUniqueOrThrow({
      where: { id: created.transfer.id },
    });
    const received = await audits(
      created.transfer.id,
      'STOCK_TRANSFER_RECEIVED',
    );
    expect(received).toHaveLength(1);
    expect(received[0].before).toEqual({
      status: 'IN_TRANSIT',
      receivedByUserId: null,
      receivedAt: null,
    });
    expect(received[0].after).toEqual({
      status: 'RECEIVED',
      receivedByUserId: actor.userId,
      receivedAt: receivedRow.receivedAt?.toISOString(),
    });
    expect(effects(received[0].metadata).balances).toEqual([
      effect(destBinId, '0.0000', '0.0000', '3.0000', '0.0000'),
    ]);
    expect(effects(received[0].metadata).movementIds).toHaveLength(1);
  });

  it('writes a cancel row with the cancelling user and no stock metadata', async () => {
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: otherWarehouseId,
      note: null,
      lines: [
        {
          productId,
          fromLocationId: sourceBinId,
          toLocationId: destBinId,
          quantity: '1',
        },
      ],
      actor,
      idempotencyKey: `${runId}-tr-cancel`,
    });
    await cancelTransfer.execute(created.transfer.id, actor);
    const stored = await prisma.stockTransfer.findUniqueOrThrow({
      where: { id: created.transfer.id },
    });
    expect(
      await audits(created.transfer.id, 'STOCK_TRANSFER_CANCELLED'),
    ).toEqual([
      expect.objectContaining({
        metadata: null,
        before: {
          status: 'DRAFT',
          cancelledByUserId: null,
          cancelledAt: null,
        },
        after: {
          status: 'CANCELLED',
          cancelledByUserId: actor.userId,
          cancelledAt: stored.cancelledAt?.toISOString(),
        },
      }),
    ]);
  });

  it('writes no transfer audit row when dispatch or receive is rejected', async () => {
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: otherWarehouseId,
      lines: [
        {
          productId,
          fromLocationId: sourceBinId,
          toLocationId: destBinId,
          quantity: '100',
        },
      ],
      actor,
      idempotencyKey: `${runId}-tr-short`,
    });
    await setBalance(sourceBinId, '1', '0');
    await expect(
      dispatchTransfer.execute(created.transfer.id, actor),
    ).rejects.toBeInstanceOf(TransferInsufficientStockError);
    await expect(
      receiveTransfer.execute(created.transfer.id, actor),
    ).rejects.toBeInstanceOf(TransferInvalidTransitionError);
    await expect(
      dispatchTransfer.execute(`${runId}-missing`, actor),
    ).rejects.toBeInstanceOf(TransferNotFoundError);

    expect(
      await audits(created.transfer.id, 'STOCK_TRANSFER_DISPATCHED'),
    ).toHaveLength(0);
    expect(
      await audits(created.transfer.id, 'STOCK_TRANSFER_RECEIVED'),
    ).toHaveLength(0);
    expect(
      await prisma.auditLog.count({ where: { entityId: `${runId}-missing` } }),
    ).toBe(0);
  });

  async function audits(entityId: string, action: string) {
    return prisma.auditLog.findMany({
      where: { entityId, action },
      orderBy: { occurredAt: 'asc' },
    });
  }

  async function location(warehouse: string, code: string, name: string) {
    const created = await prisma.location.create({
      data: { warehouseId: warehouse, code, name },
    });
    return created.id;
  }

  async function setBalance(
    locationId: string,
    onHand: string,
    reserved: string,
  ) {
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

  function effect(
    locationId: string,
    beforeOnHand: string,
    beforeReserved: string,
    afterOnHand: string,
    afterReserved: string,
  ) {
    return {
      productId,
      locationId,
      before: { onHand: beforeOnHand, reserved: beforeReserved },
      after: { onHand: afterOnHand, reserved: afterReserved },
    };
  }
});

function effects(metadata: unknown): {
  balances: Array<{
    productId: string;
    locationId: string;
    before: { onHand: string; reserved: string };
    after: { onHand: string; reserved: string };
  }>;
  movementIds: string[];
} {
  return metadata as {
    balances: Array<{
      productId: string;
      locationId: string;
      before: { onHand: string; reserved: string };
      after: { onHand: string; reserved: string };
    }>;
    movementIds: string[];
  };
}

function byBin(
  left: { locationId: string },
  right: { locationId: string },
): number {
  return left.locationId < right.locationId ? -1 : 1;
}
