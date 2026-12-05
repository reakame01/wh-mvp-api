import { Prisma, PrismaClient } from '@prisma/client';
import type { AuditActor } from '../src/application/audit/audit-entry';
import { CreatePurchaseOrderUseCase } from '../src/application/inbound/create-purchase-order.use-case';
import { RecordGoodsReceiptUseCase } from '../src/application/inbound/record-goods-receipt.use-case';
import { SubmitPurchaseOrderUseCase } from '../src/application/inbound/submit-purchase-order.use-case';
import { CreateCategoryUseCase } from '../src/application/master-data/create-category.use-case';
import { CreateCustomerUseCase } from '../src/application/master-data/create-customer.use-case';
import { CreateLocationUseCase } from '../src/application/master-data/create-location.use-case';
import { CreateProductUseCase } from '../src/application/master-data/create-product.use-case';
import { CreateSupplierUseCase } from '../src/application/master-data/create-supplier.use-case';
import { CreateWarehouseUseCase } from '../src/application/master-data/create-warehouse.use-case';
import { UpdateLocationUseCase } from '../src/application/master-data/update-location.use-case';
import { UpdateProductUseCase } from '../src/application/master-data/update-product.use-case';
import { AllocateSalesOrderUseCase } from '../src/application/outbound/allocate-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../src/application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../src/application/outbound/create-sales-order.use-case';
import { CreateTransferUseCase } from '../src/application/transfer/create-transfer.use-case';
import { DispatchTransferUseCase } from '../src/application/transfer/dispatch-transfer.use-case';
import { ReceiveTransferUseCase } from '../src/application/transfer/receive-transfer.use-case';
import { Role } from '../src/domain/auth/role';
import { LocationInactiveForReceiptError } from '../src/domain/inbound/inbound.errors';
import {
  LocationHasStockError,
  ProductHasStockError,
} from '../src/domain/master-data/master-data.errors';
import { ProductInactiveError } from '../src/domain/outbound/outbound.errors';
import { PrismaGoodsReceiptRepository } from '../src/infrastructure/inbound/prisma-goods-receipt.repository';
import { PrismaPurchaseOrderRepository } from '../src/infrastructure/inbound/prisma-purchase-order.repository';
import { PrismaCategoryRepository } from '../src/infrastructure/master-data/prisma-category.repository';
import { PrismaCustomerRepository } from '../src/infrastructure/master-data/prisma-customer.repository';
import { PrismaLocationRepository } from '../src/infrastructure/master-data/prisma-location.repository';
import { PrismaProductRepository } from '../src/infrastructure/master-data/prisma-product.repository';
import { PrismaSupplierRepository } from '../src/infrastructure/master-data/prisma-supplier.repository';
import { PrismaWarehouseRepository } from '../src/infrastructure/master-data/prisma-warehouse.repository';
import { PrismaSalesOrderRepository } from '../src/infrastructure/outbound/prisma-sales-order.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { PrismaStockTransferRepository } from '../src/infrastructure/transfer/prisma-stock-transfer.repository';

const ROUNDS = 10;

describe('deactivation guard race (integration)', () => {
  const prisma = new PrismaService();
  // Own pool, so the lock probe is not stuck behind the transaction and the writer.
  const probe = new PrismaClient();
  const products = new PrismaProductRepository(prisma);
  const locations = new PrismaLocationRepository(prisma);
  const purchaseOrders = new PrismaPurchaseOrderRepository(prisma);
  const transfers = new PrismaStockTransferRepository(prisma);
  const salesOrders = new PrismaSalesOrderRepository(prisma);
  const createProduct = new CreateProductUseCase(products);
  const updateProduct = new UpdateProductUseCase(products);
  const createLocation = new CreateLocationUseCase(locations);
  const updateLocation = new UpdateLocationUseCase(locations);
  const createPurchaseOrder = new CreatePurchaseOrderUseCase(purchaseOrders);
  const submitPurchaseOrder = new SubmitPurchaseOrderUseCase(purchaseOrders);
  const recordGoodsReceipt = new RecordGoodsReceiptUseCase(
    new PrismaGoodsReceiptRepository(prisma),
  );
  const createTransfer = new CreateTransferUseCase(transfers);
  const dispatchTransfer = new DispatchTransferUseCase(transfers);
  const receiveTransfer = new ReceiveTransferUseCase(transfers);
  const createSalesOrder = new CreateSalesOrderUseCase(salesOrders);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(salesOrders);
  const allocateSalesOrder = new AllocateSalesOrderUseCase(salesOrders);

  const runId = `dgr-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Manager };
  let categoryId = '';
  let warehouseId = '';
  let supplierId = '';
  let customerId = '';
  let seq = 0;

  beforeAll(async () => {
    await prisma.$connect();
    await probe.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@deactivation-race.test`,
        passwordHash: 'unused',
        fullName: 'Deactivation race',
        role: 'Manager',
      },
    });
    actor.userId = user.id;
    categoryId = (
      await new CreateCategoryUseCase(
        new PrismaCategoryRepository(prisma),
      ).execute({ code: code('CAT'), name: 'Race' }, actor)
    ).id;
    warehouseId = (
      await new CreateWarehouseUseCase(
        new PrismaWarehouseRepository(prisma),
      ).execute({ code: code('WH'), name: 'Race' }, actor)
    ).id;
    supplierId = (
      await new CreateSupplierUseCase(
        new PrismaSupplierRepository(prisma),
      ).execute({ code: code('SUP'), name: 'Race' }, actor)
    ).id;
    customerId = (
      await new CreateCustomerUseCase(
        new PrismaCustomerRepository(prisma),
      ).execute({ code: code('CUS'), name: 'Race' }, actor)
    ).id;
  });

  afterAll(async () => {
    await probe.$disconnect();
    await prisma.$disconnect();
  });

  it('never leaves stock in a bin that lost the race with a goods receipt', async () => {
    const product = await makeProduct('grn-race');
    const bin = await makeBin('grn-race');
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: product.id, orderedQty: '20' }],
      actor,
      idempotencyKey: key(),
    });
    const order = await submitPurchaseOrder.execute(created.order.id, actor);

    for (let round = 0; round < ROUNDS; round += 1) {
      const [deactivated, received] = await Promise.allSettled([
        updateLocation.execute({ id: bin.id, isActive: false }, actor),
        recordGoodsReceipt.execute({
          purchaseOrderId: order.id,
          lines: [
            {
              purchaseOrderLineId: order.lines[0].id,
              locationId: bin.id,
              quantityReceived: '1',
            },
          ],
          actor,
          idempotencyKey: key(),
        }),
      ]);
      assertNotDeadlock(deactivated);
      assertNotDeadlock(received);

      const row = await prisma.location.findUniqueOrThrow({
        where: { id: bin.id },
      });
      const balance = await prisma.stockBalance.findUnique({
        where: {
          productId_locationId: { productId: product.id, locationId: bin.id },
        },
      });
      const onHand = balance?.onHand.toFixed(4) ?? '0.0000';
      if (!row.isActive) {
        expect(onHand).toBe('0.0000');
        expect(received.status).toBe('rejected');
        expect(
          received.status === 'rejected' ? received.reason : null,
        ).toBeInstanceOf(LocationInactiveForReceiptError);
      } else {
        expect(deactivated.status).toBe('rejected');
        expect(
          deactivated.status === 'rejected' ? deactivated.reason : null,
        ).toBeInstanceOf(LocationHasStockError);
        expect(received.status).toBe('fulfilled');
        expect(onHand).not.toBe('0.0000');
      }
    }
  });

  it('never reserves stock of a product that was deactivated', async () => {
    const product = await makeProduct('alloc-race');
    const bin = await makeBin('alloc-race');
    await prisma.stockBalance.create({
      data: {
        productId: product.id,
        locationId: bin.id,
        onHand: new Prisma.Decimal('20'),
        reserved: new Prisma.Decimal(0),
      },
    });

    for (let round = 0; round < ROUNDS; round += 1) {
      const created = await createSalesOrder.execute({
        customerId,
        warehouseId,
        lines: [{ productId: product.id, orderedQty: '1' }],
        actor,
        idempotencyKey: key(),
      });
      await confirmSalesOrder.execute(created.order.id, actor);
      const [deactivated, allocated] = await Promise.allSettled([
        updateProduct.execute({ id: product.id, isActive: false }, actor),
        allocateSalesOrder.execute(created.order.id, actor),
      ]);
      assertNotDeadlock(deactivated);
      assertNotDeadlock(allocated);
      expect(deactivated.status).toBe('rejected');
      expect(
        deactivated.status === 'rejected' ? deactivated.reason : null,
      ).toBeInstanceOf(ProductHasStockError);

      const row = await prisma.product.findUniqueOrThrow({
        where: { id: product.id },
      });
      const balance = await prisma.stockBalance.findUniqueOrThrow({
        where: {
          productId_locationId: { productId: product.id, locationId: bin.id },
        },
      });
      if (!row.isActive) {
        expect(balance.reserved.toFixed(4)).toBe('0.0000');
      }
    }
  });

  it('does not reserve in a bin that is deactivated beside another bin', async () => {
    const product = await makeProduct('two-bins');
    const empty = await makeBin('two-bins-empty');
    const stocked = await makeBin('two-bins-stock');
    await prisma.stockBalance.create({
      data: {
        productId: product.id,
        locationId: empty.id,
        onHand: new Prisma.Decimal(0),
        reserved: new Prisma.Decimal(0),
      },
    });
    await prisma.stockBalance.create({
      data: {
        productId: product.id,
        locationId: stocked.id,
        onHand: new Prisma.Decimal('20'),
        reserved: new Prisma.Decimal(0),
      },
    });

    for (let round = 0; round < ROUNDS; round += 1) {
      if (!(await isActiveLocation(empty.id))) {
        await updateLocation.execute({ id: empty.id, isActive: true }, actor);
      }
      const created = await createSalesOrder.execute({
        customerId,
        warehouseId,
        lines: [{ productId: product.id, orderedQty: '1' }],
        actor,
        idempotencyKey: key(),
      });
      await confirmSalesOrder.execute(created.order.id, actor);
      const [deactivated, allocated] = await Promise.allSettled([
        updateLocation.execute({ id: empty.id, isActive: false }, actor),
        allocateSalesOrder.execute(created.order.id, actor),
      ]);
      assertNotDeadlock(deactivated);
      assertNotDeadlock(allocated);
      expect(deactivated.status).toBe('fulfilled');
      expect(allocated.status).toBe('fulfilled');

      const emptyBalance = await prisma.stockBalance.findUniqueOrThrow({
        where: {
          productId_locationId: {
            productId: product.id,
            locationId: empty.id,
          },
        },
      });
      expect(emptyBalance.reserved.toFixed(4)).toBe('0.0000');
      expect(await isActiveLocation(empty.id)).toBe(false);
    }
  });

  it('keeps an in-transit destination active until the receipt lands', async () => {
    const product = await makeProduct('receive-race');
    const source = await makeBin('receive-race-from');
    await prisma.stockBalance.create({
      data: {
        productId: product.id,
        locationId: source.id,
        onHand: new Prisma.Decimal('20'),
        reserved: new Prisma.Decimal(0),
      },
    });

    for (let round = 0; round < ROUNDS; round += 1) {
      const destination = await makeBin(`receive-race-to-${round}`);
      const created = await createTransfer.execute({
        fromWarehouseId: warehouseId,
        toWarehouseId: warehouseId,
        lines: [
          {
            productId: product.id,
            fromLocationId: source.id,
            toLocationId: destination.id,
            quantity: '1',
          },
        ],
        actor,
        idempotencyKey: key(),
      });
      await dispatchTransfer.execute(created.transfer.id, actor);
      const [deactivated, received] = await Promise.allSettled([
        updateLocation.execute({ id: destination.id, isActive: false }, actor),
        receiveTransfer.execute(created.transfer.id, actor),
      ]);
      assertNotDeadlock(deactivated);
      assertNotDeadlock(received);
      expect(deactivated.status).toBe('rejected');
      expect(
        deactivated.status === 'rejected' ? deactivated.reason : null,
      ).toBeInstanceOf(LocationHasStockError);
      expect(received.status).toBe('fulfilled');
      expect(await isActiveLocation(destination.id)).toBe(true);
      const balance = await prisma.stockBalance.findUniqueOrThrow({
        where: {
          productId_locationId: {
            productId: product.id,
            locationId: destination.id,
          },
        },
      });
      expect(balance.onHand.toFixed(4)).toBe('1.0000');
    }
  });

  it('makes a waiting goods receipt see the bin deactivation that it waited for', async () => {
    const product = await makeProduct('held-bin');
    const bin = await makeBin('held-bin');
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: product.id, orderedQty: '1' }],
      actor,
      idempotencyKey: key(),
    });
    const order = await submitPurchaseOrder.execute(created.order.id, actor);
    let pending: Promise<unknown> = Promise.resolve();
    await holdDeactivation('locations', bin.id, async () => {
      pending = recordGoodsReceipt.execute({
        purchaseOrderId: order.id,
        lines: [
          {
            purchaseOrderLineId: order.lines[0].id,
            locationId: bin.id,
            quantityReceived: '1',
          },
        ],
        actor,
        idempotencyKey: key(),
      });
      await waitForLockWaiter('FOR SHARE');
    });

    await expect(pending).rejects.toBeInstanceOf(
      LocationInactiveForReceiptError,
    );
    expect(await isActiveLocation(bin.id)).toBe(false);
  });

  it('makes a waiting allocation see the product deactivation that it waited for', async () => {
    const product = await makeProduct('held-product');
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId: product.id, orderedQty: '1' }],
      actor,
      idempotencyKey: key(),
    });
    await confirmSalesOrder.execute(created.order.id, actor);

    let pending: Promise<unknown> = Promise.resolve();
    await holdDeactivation('products', product.id, async () => {
      pending = allocateSalesOrder.execute(created.order.id, actor);
      await waitForLockWaiter('FOR SHARE');
    });

    await expect(pending).rejects.toBeInstanceOf(ProductInactiveError);
  });

  function key(): string {
    seq += 1;
    return `${runId}-${seq}`;
  }

  function code(prefix: string): string {
    return `${prefix}-${key()}`.slice(0, 32);
  }

  function makeProduct(name: string) {
    return createProduct.execute(
      {
        sku: code('SKU'),
        name,
        categoryId,
        unit: 'EA',
        reorderPoint: '0',
      },
      actor,
    );
  }

  function makeBin(name: string) {
    return createLocation.execute(
      { warehouseId, code: code('BIN'), name },
      actor,
    );
  }

  async function isActiveLocation(id: string): Promise<boolean> {
    const row = await prisma.location.findUniqueOrThrow({ where: { id } });
    return row.isActive;
  }

  /**
   * Holds a master-row deactivation open until `whileHeld` returns, then
   * commits. `whileHeld` starts the writer and waits until that writer is
   * blocked, so the writer decides from the row it waited for.
   */
  async function holdDeactivation(
    table: 'products' | 'locations',
    id: string,
    whileHeld: () => Promise<void>,
  ): Promise<void> {
    let release = (): void => undefined;
    let markHeld = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = new Promise<void>((resolve) => {
      markHeld = resolve;
    });
    const transaction = prisma.$transaction(
      async (tx) => {
        if (table === 'products') {
          await tx.$queryRaw`
            SELECT is_active FROM products WHERE id = ${id} FOR UPDATE
          `;
          await tx.$executeRaw`
            UPDATE products SET is_active = false, updated_at = NOW()
            WHERE id = ${id}
          `;
        } else {
          await tx.$queryRaw`
            SELECT is_active FROM locations WHERE id = ${id} FOR UPDATE
          `;
          await tx.$executeRaw`
            UPDATE locations SET is_active = false, updated_at = NOW()
            WHERE id = ${id}
          `;
        }
        markHeld();
        await gate;
      },
      { timeout: 20_000 },
    );
    const watching = transaction.catch((error: unknown) => error);
    let failure: unknown;
    try {
      await Promise.race([held, watching]);
      await whileHeld();
    } catch (error) {
      failure = error;
    } finally {
      release();
    }
    const outcome = await watching;
    if (outcome instanceof Error) {
      throw outcome;
    }
    if (failure instanceof Error) {
      throw failure;
    }
  }

  async function waitForLockWaiter(snippet: string): Promise<void> {
    const deadline = Date.now() + 8_000;
    const pattern = `%${snippet}%`;
    while (Date.now() < deadline) {
      const rows = await probe.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM pg_stat_activity
        WHERE wait_event_type = 'Lock'
          AND query ILIKE ${pattern}
      `;
      if (Number(rows[0]?.count ?? 0) > 0) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    throw new Error(`no session waited on a lock for "${snippet}"`);
  }
});

function assertNotDeadlock(result: PromiseSettledResult<unknown>): void {
  if (result.status === 'fulfilled') {
    return;
  }
  const message =
    result.reason instanceof Error
      ? result.reason.message
      : String(result.reason);
  expect(message).not.toMatch(/40P01|deadlock/i);
}
