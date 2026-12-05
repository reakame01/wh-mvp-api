import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { AllocateSalesOrderUseCase } from '../src/application/outbound/allocate-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../src/application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../src/application/outbound/create-sales-order.use-case';
import { GetPickListUseCase } from '../src/application/outbound/get-pick-list.use-case';
import { PickSalesOrderUseCase } from '../src/application/outbound/pick-sales-order.use-case';
import { ShipSalesOrderUseCase } from '../src/application/outbound/ship-sales-order.use-case';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { OutboundInvalidTransitionError } from '../src/domain/outbound/outbound.errors';
import { PrismaSalesOrderRepository } from '../src/infrastructure/outbound/prisma-sales-order.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';

describe('sales order pick and ship (integration)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaSalesOrderRepository(prisma);
  const createSalesOrder = new CreateSalesOrderUseCase(repository);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(repository);
  const allocateSalesOrder = new AllocateSalesOrderUseCase(repository);
  const pickSalesOrder = new PickSalesOrderUseCase(repository);
  const shipSalesOrder = new ShipSalesOrderUseCase(repository);
  const getPickList = new GetPickListUseCase(repository);
  const adjust = new RecordAdjustmentUseCase(
    new PrismaStockLedgerRepository(prisma),
  );
  const runId = `pick-${Date.now()}`;

  let userId = '';
  let customerId = '';
  let warehouseId = '';
  let categoryId = '';
  let productA = '';
  let locA01 = '';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@pick.test`,
        passwordHash: 'unused-for-pick-test',
        fullName: 'Pick Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const customer = await prisma.customer.create({
      data: { code: `CUS-${runId}`.slice(0, 32), name: 'Pick Customer' },
    });
    customerId = customer.id;
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`.slice(0, 32), name: 'Pick WH' },
    });
    warehouseId = warehouse.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Pick Category' },
    });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'Pick Widget',
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productA = product.id;
    const location = await prisma.location.create({
      data: { warehouseId, code: 'A-01', name: 'Bin A-01' },
    });
    locA01 = location.id;
  });

  beforeEach(async () => {
    await deleteUnshippedOrders();
    await setBalance(productA, locA01, '5.0000', '0.0000');
  });

  afterAll(async () => {
    await deleteUnshippedOrders();
    await prisma.stockBalance.deleteMany({ where: { productId: productA } });
    const movements = await prisma.stockMovement.count({
      where: { createdByUserId: userId },
    });
    if (movements === 0) {
      await prisma.location.deleteMany({ where: { id: locA01 } });
      await prisma.product.deleteMany({ where: { id: productA } });
      await prisma.category.deleteMany({ where: { id: categoryId } });
      await prisma.warehouse.deleteMany({ where: { id: warehouseId } });
      const auditRows = await prisma.auditLog.count({
        where: { actorUserId: userId },
      });
      if (auditRows === 0) {
        await prisma.user.deleteMany({ where: { id: userId } });
      }
      await prisma.customer.deleteMany({ where: { id: customerId } });
    }
    await prisma.$disconnect();
  });

  it('picks an allocated order without moving stock', async () => {
    const order = await allocatedOrder('2.0000', 'pick-once');
    const movements = await movementCount(productA, locA01);

    const picked = await pickSalesOrder.execute(order.id, {
      userId,
      role: Role.Staff,
    });

    expect(picked.status).toBe('PICKED');
    const allocation = await prisma.stockAllocation.findFirstOrThrow({
      where: { salesOrderId: order.id },
    });
    expect(allocation.status).toBe('ACTIVE');
    expect(allocation.closedAt).toBeNull();
    expect(await readBalance(productA, locA01)).toEqual({
      onHand: '5.0000',
      reserved: '2.0000',
    });
    expect(await movementCount(productA, locA01)).toBe(movements);
    const list = await getPickList.execute(order.id);
    expect(list.status).toBe('PICKED');
    expect(list.items).toEqual([
      expect.objectContaining({
        allocationId: allocation.id,
        quantity: '2.0000',
        locationCode: 'A-01',
      }),
    ]);
  });

  it('returns null when the order is not allocated', async () => {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId: productA, orderedQty: '1.0000' }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-confirmed`,
    });
    const confirmed = await confirmSalesOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });

    await expect(
      pickSalesOrder.execute(confirmed.id, { userId, role: Role.Staff }),
    ).rejects.toBeInstanceOf(OutboundInvalidTransitionError);
    await expect(
      repository.pickIfAllocated(confirmed.id, { userId, role: Role.Staff }),
    ).resolves.toBeNull();
  });

  it('returns null when the order was already picked', async () => {
    const order = await allocatedOrder('1.0000', 'pick-twice');
    await pickSalesOrder.execute(order.id, { userId, role: Role.Staff });

    await expect(
      repository.pickIfAllocated(order.id, { userId, role: Role.Staff }),
    ).resolves.toBeNull();
    await expect(
      pickSalesOrder.execute(order.id, { userId, role: Role.Staff }),
    ).rejects.toBeInstanceOf(OutboundInvalidTransitionError);
  });

  it('ships one allocation as a single ISSUE movement', async () => {
    const bin = await stockedBin('ship-one', '5.0000');
    const order = await allocatedOn(bin, '2.0000', 'ship-one');
    await pickSalesOrder.execute(order.id, { userId, role: Role.Staff });

    const shipped = await shipSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(shipped.status).toBe('SHIPPED');
    expect(shipped.allocations).toHaveLength(1);
    const allocation = shipped.allocations[0];
    expect(allocation.status).toBe('CONSUMED');
    expect(allocation.quantity).toBe('2.0000');
    const movement = await prisma.stockMovement.findUniqueOrThrow({
      where: { id: allocation.movementId },
    });
    expect(movement).toEqual(
      expect.objectContaining({
        type: 'ISSUE',
        productId: bin.productId,
        locationId: bin.locationId,
        reasonCode: null,
        note: null,
        goodsReceiptLineId: null,
        stockAllocationId: allocation.id,
        idempotencyKey: `ship:${allocation.id}`,
        createdByUserId: userId,
      }),
    );
    expect(movement.quantityDelta.toFixed(4)).toBe('-2.0000');
    const stored = await prisma.stockAllocation.findUniqueOrThrow({
      where: { id: allocation.id },
    });
    expect(stored.status).toBe('CONSUMED');
    expect(stored.closedAt).not.toBeNull();
    await expectLedger(bin.productId, bin.locationId);
    expect(await readBalance(bin.productId, bin.locationId)).toEqual({
      onHand: '3.0000',
      reserved: '0.0000',
    });
  });

  it('writes one ISSUE for every allocation across lines and bins', async () => {
    const narrow = await stockedBin('narrow', '3.0000', 'C-01');
    const overflow = await stockedBin(
      'overflow',
      '5.0000',
      'C-02',
      narrow.productId,
    );
    const other = await stockedBin('other', '1.0000', 'D-01');
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [
        { productId: narrow.productId, orderedQty: '6.0000' },
        { productId: other.productId, orderedQty: '1.0000' },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-three`,
    });
    const confirmed = await confirmSalesOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
    await allocateSalesOrder.execute(confirmed.id, {
      userId: userId,
      role: Role.Staff,
    });
    await pickSalesOrder.execute(confirmed.id, { userId, role: Role.Staff });

    const shipped = await shipSalesOrder.execute(confirmed.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(shipped.allocations).toHaveLength(3);
    expect(
      shipped.allocations.map((row) => `${row.lineNumber}:${row.locationCode}`),
    ).toEqual(['1:C-01', '1:C-02', '2:D-01']);
    const movements = await prisma.stockMovement.findMany({
      where: { id: { in: shipped.allocations.map((row) => row.movementId) } },
    });
    expect(movements).toHaveLength(3);
    expect(movements.every((row) => row.type === 'ISSUE')).toBe(true);
    await expectLedger(narrow.productId, narrow.locationId);
    await expectLedger(overflow.productId, overflow.locationId);
    await expectLedger(other.productId, other.locationId);
  });

  it('ships one order without releasing another reservation in the same bin', async () => {
    const bin = await stockedBin('shared', '5.0000');
    const first = await allocatedOn(bin, '2.0000', 'shared-a');
    const second = await allocatedOn(bin, '1.0000', 'shared-b');
    await pickSalesOrder.execute(first.id, { userId, role: Role.Staff });

    await shipSalesOrder.execute(first.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(await readBalance(bin.productId, bin.locationId)).toEqual({
      onHand: '3.0000',
      reserved: '1.0000',
    });
    const remaining = await prisma.stockAllocation.findFirstOrThrow({
      where: { salesOrderId: second.id },
    });
    expect(remaining.status).toBe('ACTIVE');
    await expectLedger(bin.productId, bin.locationId);
  });

  it('ships after the product and location were deactivated', async () => {
    const bin = await stockedBin('inactive', '4.0000');
    const order = await allocatedOn(bin, '1.0000', 'inactive');
    await prisma.product.update({
      where: { id: bin.productId },
      data: { isActive: false },
    });
    await prisma.location.update({
      where: { id: bin.locationId },
      data: { isActive: false },
    });
    await pickSalesOrder.execute(order.id, { userId, role: Role.Staff });

    const shipped = await shipSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(shipped.status).toBe('SHIPPED');
    expect(shipped.allocations[0].status).toBe('CONSUMED');
    await expectLedger(bin.productId, bin.locationId);
  });

  it('does not ship an order that is only allocated', async () => {
    const bin = await stockedBin('too-early', '5.0000');
    const order = await allocatedOn(bin, '2.0000', 'too-early');
    const before = await movementCount(bin.productId, bin.locationId);

    await expect(
      repository.shipIfPicked(order.id, { userId: userId, role: Role.Staff }),
    ).resolves.toBeNull();
    await expect(
      shipSalesOrder.execute(order.id, { userId: userId, role: Role.Staff }),
    ).rejects.toBeInstanceOf(OutboundInvalidTransitionError);
    expect(await movementCount(bin.productId, bin.locationId)).toBe(before);
  });

  it('does not ship the same order twice', async () => {
    const bin = await stockedBin('twice', '5.0000');
    const order = await allocatedOn(bin, '2.0000', 'twice');
    await pickSalesOrder.execute(order.id, { userId, role: Role.Staff });
    await shipSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });
    const before = await movementCount(bin.productId, bin.locationId);

    await expect(
      repository.shipIfPicked(order.id, { userId: userId, role: Role.Staff }),
    ).resolves.toBeNull();
    expect(await movementCount(bin.productId, bin.locationId)).toBe(before);
    await expect(
      repository.cancelIfAllowed(order.id, { userId, role: Role.Staff }),
    ).resolves.toBeNull();
    await expect(getPickList.execute(order.id)).resolves.toEqual({
      salesOrderId: order.id,
      status: 'SHIPPED',
      items: [],
    });
  });

  it('lets only one of two concurrent ships succeed', async () => {
    const bin = await stockedBin('race', '5.0000');
    const order = await allocatedOn(bin, '2.0000', 'race');
    await pickSalesOrder.execute(order.id, { userId, role: Role.Staff });

    const results = await Promise.allSettled([
      repository.shipIfPicked(order.id, { userId: userId, role: Role.Staff }),
      repository.shipIfPicked(order.id, { userId: userId, role: Role.Staff }),
    ]);

    const outcomes = results.map((result) => {
      if (result.status === 'rejected') {
        expect(result.reason).toEqual(
          expect.objectContaining({ code: 'P2034' }),
        );
        return 'conflict';
      }
      return result.value === null ? 'null' : 'shipped';
    });
    expect(outcomes.filter((outcome) => outcome === 'shipped')).toHaveLength(1);
    expect(
      outcomes.filter(
        (outcome) => outcome === 'null' || outcome === 'conflict',
      ),
    ).toHaveLength(1);
    expect(
      await prisma.stockMovement.count({
        where: {
          productId: bin.productId,
          locationId: bin.locationId,
          type: 'ISSUE',
        },
      }),
    ).toBe(1);
    expect(await readBalance(bin.productId, bin.locationId)).toEqual({
      onHand: '3.0000',
      reserved: '0.0000',
    });
    const stored = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(stored.status).toBe('SHIPPED');
  });

  it('ships a fractional quantity down to zero on hand', async () => {
    const bin = await stockedBin('fraction', '1.2500');
    const order = await allocatedOn(bin, '1.2500', 'fraction');
    await pickSalesOrder.execute(order.id, { userId, role: Role.Staff });

    const shipped = await shipSalesOrder.execute(order.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(shipped.allocations[0].quantity).toBe('1.2500');
    const movement = await prisma.stockMovement.findUniqueOrThrow({
      where: { id: shipped.allocations[0].movementId },
    });
    expect(movement.quantityDelta.toFixed(4)).toBe('-1.2500');
    expect(await readBalance(bin.productId, bin.locationId)).toEqual({
      onHand: '0.0000',
      reserved: '0.0000',
    });
    await expectLedger(bin.productId, bin.locationId);
  });

  async function deleteUnshippedOrders(): Promise<void> {
    await prisma.stockAllocation.deleteMany({
      where: { createdByUserId: userId, stockMovement: { is: null } },
    });
    await prisma.salesOrderLine.deleteMany({
      where: {
        salesOrder: { createdByUserId: userId },
        stockAllocations: { none: {} },
      },
    });
    await prisma.salesOrder.deleteMany({
      where: { createdByUserId: userId, stockAllocations: { none: {} } },
    });
  }

  async function allocatedOrder(qty: string, key: string) {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId: productA, orderedQty: qty }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-${key}`,
    });
    const confirmed = await confirmSalesOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
    return allocateSalesOrder.execute(confirmed.id, {
      userId: userId,
      role: Role.Staff,
    });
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
    return {
      onHand: row.onHand.toFixed(4),
      reserved: row.reserved.toFixed(4),
    };
  }

  async function movementCount(
    productId: string,
    locationId: string,
  ): Promise<number> {
    return prisma.stockMovement.count({ where: { productId, locationId } });
  }

  async function stockedBin(
    key: string,
    quantity: string,
    code = key,
    productId?: string,
  ): Promise<{ productId: string; locationId: string }> {
    const product =
      productId ??
      (
        await prisma.product.create({
          data: {
            sku: `SKU-${runId}-${key}`.slice(0, 32),
            name: `Ship ${key}`,
            categoryId,
            unit: 'EA',
            reorderPoint: new Prisma.Decimal('1'),
          },
        })
      ).id;
    const location = await prisma.location.create({
      data: { warehouseId, code, name: `Bin ${key}` },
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

  async function allocatedOn(
    bin: { productId: string; locationId: string },
    qty: string,
    key: string,
  ) {
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId: bin.productId, orderedQty: qty }],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-${key}`,
    });
    const confirmed = await confirmSalesOrder.execute(created.order.id, {
      userId,
      role: Role.Staff,
    });
    return allocateSalesOrder.execute(confirmed.id, {
      userId: userId,
      role: Role.Staff,
    });
  }

  async function expectLedger(
    productId: string,
    locationId: string,
  ): Promise<void> {
    const balance = await prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: { productId, locationId } },
    });
    const moved = await prisma.stockMovement.aggregate({
      where: { productId, locationId },
      _sum: { quantityDelta: true },
    });
    const reserved = await prisma.stockAllocation.aggregate({
      where: { productId, locationId, status: 'ACTIVE' },
      _sum: { quantity: true },
    });
    expect(balance.onHand.toFixed(4)).toBe(
      moved._sum.quantityDelta?.toFixed(4) ?? '0.0000',
    );
    expect(balance.reserved.toFixed(4)).toBe(
      reserved._sum.quantity?.toFixed(4) ?? '0.0000',
    );
  }
});
