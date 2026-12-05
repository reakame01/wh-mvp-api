import { Role } from '../src/domain/auth/role';
import { Prisma } from '@prisma/client';
import { CancelTransferUseCase } from '../src/application/transfer/cancel-transfer.use-case';
import { CreateTransferUseCase } from '../src/application/transfer/create-transfer.use-case';
import { GetTransferUseCase } from '../src/application/transfer/get-transfer.use-case';
import { ListTransfersUseCase } from '../src/application/transfer/list-transfers.use-case';
import { PrismaStockTransferRepository } from '../src/infrastructure/transfer/prisma-stock-transfer.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import {
  TransferInvalidInputError,
  TransferInvalidTransitionError,
} from '../src/domain/transfer/transfer.errors';

describe('transfers (integration)', () => {
  const prisma = new PrismaService();
  const repository = new PrismaStockTransferRepository(prisma);
  const createTransfer = new CreateTransferUseCase(repository);
  const cancelTransfer = new CancelTransferUseCase(repository);
  const getTransfer = new GetTransferUseCase(repository);
  const listTransfers = new ListTransfersUseCase(repository);
  const runId = `tr-${Date.now()}`;

  let userId = '';
  let fromWarehouseId = '';
  let toWarehouseId = '';
  let categoryId = '';
  let productId = '';
  let otherProductId = '';
  let fromBinId = '';
  let fromBinCode = '';
  let secondFromBinId = '';
  let toBinId = '';
  let toBinCode = '';
  let sameWarehouseBinId = '';
  let inactiveBinId = '';
  const createdTransferIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@transfer.test`,
        passwordHash: 'unused-for-transfer-test',
        fullName: 'Transfer Tester',
        role: 'Manager',
        isActive: true,
      },
    });
    userId = user.id;
    const fromWarehouse = await prisma.warehouse.create({
      data: { code: `WF-${runId}`.slice(0, 32), name: 'Transfer Source' },
    });
    fromWarehouseId = fromWarehouse.id;
    const toWarehouse = await prisma.warehouse.create({
      data: { code: `WT-${runId}`.slice(0, 32), name: 'Transfer Destination' },
    });
    toWarehouseId = toWarehouse.id;
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'Transfer Category' },
    });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}a`.slice(0, 32),
        name: 'Transfer Widget',
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
    const other = await prisma.product.create({
      data: {
        sku: `SKU-${runId}b`.slice(0, 32),
        name: 'Transfer Gadget',
        categoryId,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    otherProductId = other.id;

    fromBinCode = `A-${runId}`.slice(0, 32);
    const fromBin = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: fromBinCode,
        name: 'Source bin',
      },
    });
    fromBinId = fromBin.id;
    const secondFrom = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: `A2-${runId}`.slice(0, 32),
        name: 'Second source bin',
      },
    });
    secondFromBinId = secondFrom.id;
    toBinCode = `B-${runId}`.slice(0, 32);
    const toBin = await prisma.location.create({
      data: {
        warehouseId: toWarehouseId,
        code: toBinCode,
        name: 'Destination bin',
      },
    });
    toBinId = toBin.id;
    const sameWarehouse = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: `C-${runId}`.slice(0, 32),
        name: 'Same warehouse bin',
      },
    });
    sameWarehouseBinId = sameWarehouse.id;
    const inactive = await prisma.location.create({
      data: {
        warehouseId: fromWarehouseId,
        code: `X-${runId}`.slice(0, 32),
        name: 'Inactive bin',
        isActive: false,
      },
    });
    inactiveBinId = inactive.id;

    await prisma.stockBalance.create({
      data: {
        productId,
        locationId: fromBinId,
        onHand: new Prisma.Decimal('10.0000'),
        reserved: new Prisma.Decimal('0.0000'),
      },
    });
  });

  afterAll(async () => {
    await prisma.stockTransferLine.deleteMany({
      where: { stockTransferId: { in: createdTransferIds } },
    });
    await prisma.stockTransfer.deleteMany({
      where: { id: { in: createdTransferIds } },
    });
    await prisma.stockBalance.deleteMany({
      where: { productId: { in: [productId, otherProductId] } },
    });
    await prisma.location.deleteMany({
      where: {
        id: {
          in: [
            fromBinId,
            secondFromBinId,
            toBinId,
            sameWarehouseBinId,
            inactiveBinId,
          ],
        },
      },
    });
    await prisma.product.deleteMany({
      where: { id: { in: [productId, otherProductId] } },
    });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.warehouse.deleteMany({
      where: { id: { in: [fromWarehouseId, toWarehouseId] } },
    });
    const auditRows = await prisma.auditLog.count({
      where: { actorUserId: userId },
    });
    if (auditRows === 0) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it('stores a DRAFT with a TR number, line order, sku, and bin codes', async () => {
    const before = await stockSnapshot(productId);

    const created = await createTransfer.execute({
      fromWarehouseId,
      toWarehouseId,
      note: 'Rebalance',
      lines: [
        {
          productId,
          fromLocationId: fromBinId,
          toLocationId: toBinId,
          quantity: '3',
        },
        {
          productId,
          fromLocationId: secondFromBinId,
          toLocationId: toBinId,
          quantity: '1.5',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-create`,
    });
    createdTransferIds.push(created.transfer.id);

    expect(created.replayed).toBe(false);
    expect(created.transfer.status).toBe('DRAFT');
    expect(created.transfer.number).toMatch(/^TR-\d{6}$/);
    expect(created.transfer.note).toBe('Rebalance');
    expect(created.transfer.cancelledAt).toBeNull();
    expect(created.transfer.dispatchedAt).toBeNull();
    expect(created.transfer.receivedAt).toBeNull();
    expect(created.transfer.lines).toEqual([
      expect.objectContaining({
        lineNumber: 1,
        productId,
        productSku: `SKU-${runId}a`.slice(0, 32),
        fromLocationId: fromBinId,
        fromLocationCode: fromBinCode,
        toLocationId: toBinId,
        toLocationCode: toBinCode,
        quantity: '3.0000',
      }),
      expect.objectContaining({
        lineNumber: 2,
        productId,
        fromLocationId: secondFromBinId,
        quantity: '1.5000',
      }),
    ]);
    expect(await stockSnapshot(productId)).toEqual(before);
  });

  it('stores a transfer inside one warehouse', async () => {
    const created = await createTransfer.execute({
      fromWarehouseId,
      toWarehouseId: fromWarehouseId,
      lines: [
        {
          productId,
          fromLocationId: fromBinId,
          toLocationId: sameWarehouseBinId,
          quantity: '1.0000',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-same-wh`,
    });
    createdTransferIds.push(created.transfer.id);

    expect(created.transfer.fromWarehouseId).toBe(fromWarehouseId);
    expect(created.transfer.toWarehouseId).toBe(fromWarehouseId);
    expect(created.transfer.status).toBe('DRAFT');
  });

  it('returns the same transfer when the key is repeated', async () => {
    const first = await createTransfer.execute({
      fromWarehouseId,
      toWarehouseId,
      lines: [
        {
          productId,
          fromLocationId: fromBinId,
          toLocationId: toBinId,
          quantity: '1.0000',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-replay`,
    });
    createdTransferIds.push(first.transfer.id);
    const second = await createTransfer.execute({
      fromWarehouseId,
      toWarehouseId,
      lines: [
        {
          productId,
          fromLocationId: secondFromBinId,
          toLocationId: toBinId,
          quantity: '9.0000',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-replay`,
    });

    expect(second.replayed).toBe(true);
    expect(second.transfer.id).toBe(first.transfer.id);
    expect(second.transfer.lines[0].quantity).toBe('1.0000');
    const count = await prisma.stockTransfer.count({
      where: {
        createdByUserId: userId,
        idempotencyKey: `${runId}-replay`,
      },
    });
    expect(count).toBe(1);
  });

  it('assigns distinct numbers to two concurrent creates', async () => {
    const make = (name: string) =>
      createTransfer.execute({
        fromWarehouseId,
        toWarehouseId,
        lines: [
          {
            productId,
            fromLocationId: fromBinId,
            toLocationId: toBinId,
            quantity: '1.0000',
          },
        ],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-${name}`,
      });

    const [a, b] = await Promise.all([make('conc-a'), make('conc-b')]);
    createdTransferIds.push(a.transfer.id, b.transfer.id);

    expect(a.transfer.number).not.toBe(b.transfer.number);
    expect(a.transfer.number).toMatch(/^TR-\d{6}$/);
    expect(b.transfer.number).toMatch(/^TR-\d{6}$/);
  });

  it('rejects a bin that sits in the wrong warehouse and writes no row', async () => {
    const result = await repository.create({
      fromWarehouseId,
      toWarehouseId,
      note: null,
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-wrong-bin`,
      lines: [
        {
          productId,
          fromLocationId: fromBinId,
          toLocationId: fromBinId,
          quantity: '1.0000',
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('location_wrong_warehouse');
      expect(result.detail).toContain('toLocationId');
    }
    const count = await prisma.stockTransfer.count({
      where: { idempotencyKey: `${runId}-wrong-bin` },
    });
    expect(count).toBe(0);
  });

  it('rejects an inactive bin', async () => {
    const result = await repository.create({
      fromWarehouseId,
      toWarehouseId: fromWarehouseId,
      note: null,
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-inactive-bin`,
      lines: [
        {
          productId,
          fromLocationId: inactiveBinId,
          toLocationId: sameWarehouseBinId,
          quantity: '1.0000',
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('location_inactive');
    }
  });

  it('cancels a draft, records the caller, and leaves stock unchanged', async () => {
    const before = await stockSnapshot(productId);
    const created = await createTransfer.execute({
      fromWarehouseId,
      toWarehouseId,
      lines: [
        {
          productId,
          fromLocationId: fromBinId,
          toLocationId: toBinId,
          quantity: '2.0000',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-cancel`,
    });
    createdTransferIds.push(created.transfer.id);

    const cancelled = await cancelTransfer.execute(created.transfer.id, {
      userId: userId,
      role: Role.Staff,
    });

    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancelledByUserId).toBe(userId);
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    expect(await stockSnapshot(productId)).toEqual(before);
  });

  it('lets only one of two concurrent cancels win', async () => {
    const created = await createTransfer.execute({
      fromWarehouseId,
      toWarehouseId,
      lines: [
        {
          productId,
          fromLocationId: fromBinId,
          toLocationId: toBinId,
          quantity: '2.0000',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-cancel-race`,
    });
    createdTransferIds.push(created.transfer.id);

    const results = await Promise.allSettled([
      cancelTransfer.execute(created.transfer.id, {
        userId: userId,
        role: Role.Staff,
      }),
      cancelTransfer.execute(created.transfer.id, {
        userId: userId,
        role: Role.Staff,
      }),
    ]);

    const succeeded = results.filter((result) => result.status === 'fulfilled');
    const failed = results.filter((result) => result.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBeInstanceOf(TransferInvalidTransitionError);
    const stored = await prisma.stockTransfer.findUniqueOrThrow({
      where: { id: created.transfer.id },
    });
    expect(stored.status).toBe('CANCELLED');
  });

  it('reads one transfer and filters the list without counting the whole table', async () => {
    const created = await createTransfer.execute({
      fromWarehouseId,
      toWarehouseId,
      lines: [
        {
          productId,
          fromLocationId: fromBinId,
          toLocationId: toBinId,
          quantity: '4.0000',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-list`,
    });
    createdTransferIds.push(created.transfer.id);
    const decoy = await createTransfer.execute({
      fromWarehouseId: toWarehouseId,
      toWarehouseId: fromWarehouseId,
      lines: [
        {
          productId: otherProductId,
          fromLocationId: toBinId,
          toLocationId: fromBinId,
          quantity: '1.0000',
        },
      ],
      actor: { userId: userId, role: Role.Staff },
      idempotencyKey: `${runId}-decoy`,
    });
    createdTransferIds.push(decoy.transfer.id);

    const loaded = await getTransfer.execute(created.transfer.id);
    expect(loaded.lines[0]).toEqual(
      expect.objectContaining({
        productSku: `SKU-${runId}a`.slice(0, 32),
        fromLocationCode: fromBinCode,
        toLocationCode: toBinCode,
      }),
    );

    const listed = await listTransfers.execute({
      status: 'DRAFT',
      fromWarehouseId,
      productId,
      search: created.transfer.number,
      page: 1,
      pageSize: 20,
    });

    expect(listed.data.map((row) => row.id)).toEqual([created.transfer.id]);
    expect(listed.data[0]).not.toHaveProperty('lines');
    expect(listed.meta).toMatchObject({ page: 1, total: 1 });
  });

  it('lets only one row win when two creates race with the same key', async () => {
    const make = () =>
      createTransfer.execute({
        fromWarehouseId,
        toWarehouseId,
        lines: [
          {
            productId,
            fromLocationId: fromBinId,
            toLocationId: toBinId,
            quantity: '5.0000',
          },
        ],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-race-key`,
      });

    const results = await Promise.all([make(), make()]);
    createdTransferIds.push(results[0].transfer.id);

    expect(results[0].transfer.id).toBe(results[1].transfer.id);
    expect(results.map((result) => result.replayed).sort()).toEqual([
      false,
      true,
    ]);
    const count = await prisma.stockTransfer.count({
      where: {
        createdByUserId: userId,
        idempotencyKey: `${runId}-race-key`,
      },
    });
    expect(count).toBe(1);
  });

  it('rejects a wrong-warehouse bin at the use case as invalid input', async () => {
    await expect(
      createTransfer.execute({
        fromWarehouseId,
        toWarehouseId,
        lines: [
          {
            productId,
            fromLocationId: fromBinId,
            toLocationId: secondFromBinId,
            quantity: '1.0000',
          },
        ],
        actor: { userId: userId, role: Role.Staff },
        idempotencyKey: `${runId}-wrong-bin-usecase`,
      }),
    ).rejects.toBeInstanceOf(TransferInvalidInputError);
  });

  async function stockSnapshot(id: string) {
    const balances = await prisma.stockBalance.findMany({
      where: { productId: id },
      orderBy: { locationId: 'asc' },
    });
    const movements = await prisma.stockMovement.count({
      where: { productId: id },
    });
    const inTransit = await prisma.$queryRaw<
      Array<{ quantity: Prisma.Decimal }>
    >`
      SELECT quantity
      FROM stock_in_transit
      WHERE product_id = ${id}
    `;
    return {
      balances: balances.map((row) => ({
        locationId: row.locationId,
        onHand: row.onHand.toFixed(4),
        reserved: row.reserved.toFixed(4),
      })),
      movements,
      inTransit: inTransit.map((row) => row.quantity.toFixed(4)),
    };
  }
});
