import { Prisma } from '@prisma/client';
import { CreateCategoryUseCase } from '../src/application/master-data/create-category.use-case';
import { CreateCustomerUseCase } from '../src/application/master-data/create-customer.use-case';
import { CreateLocationUseCase } from '../src/application/master-data/create-location.use-case';
import { CreateProductUseCase } from '../src/application/master-data/create-product.use-case';
import { CreateSupplierUseCase } from '../src/application/master-data/create-supplier.use-case';
import { CreateWarehouseUseCase } from '../src/application/master-data/create-warehouse.use-case';
import { UpdateLocationUseCase } from '../src/application/master-data/update-location.use-case';
import { UpdateProductUseCase } from '../src/application/master-data/update-product.use-case';
import { CancelPurchaseOrderUseCase } from '../src/application/inbound/cancel-purchase-order.use-case';
import { CreatePurchaseOrderUseCase } from '../src/application/inbound/create-purchase-order.use-case';
import { RecordGoodsReceiptUseCase } from '../src/application/inbound/record-goods-receipt.use-case';
import { SubmitPurchaseOrderUseCase } from '../src/application/inbound/submit-purchase-order.use-case';
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { CreateTransferUseCase } from '../src/application/transfer/create-transfer.use-case';
import { DispatchTransferUseCase } from '../src/application/transfer/dispatch-transfer.use-case';
import type { AuditActor } from '../src/application/audit/audit-entry';
import { Role } from '../src/domain/auth/role';
import type { PurchaseOrder } from '../src/domain/inbound/purchase-order';
import {
  LocationHasStockError,
  ProductHasOpenPurchaseOrdersError,
  ProductHasStockError,
} from '../src/domain/master-data/master-data.errors';
import { PrismaCategoryRepository } from '../src/infrastructure/master-data/prisma-category.repository';
import { PrismaCustomerRepository } from '../src/infrastructure/master-data/prisma-customer.repository';
import { PrismaLocationRepository } from '../src/infrastructure/master-data/prisma-location.repository';
import { PrismaProductRepository } from '../src/infrastructure/master-data/prisma-product.repository';
import { PrismaSupplierRepository } from '../src/infrastructure/master-data/prisma-supplier.repository';
import { PrismaWarehouseRepository } from '../src/infrastructure/master-data/prisma-warehouse.repository';
import { PrismaGoodsReceiptRepository } from '../src/infrastructure/inbound/prisma-goods-receipt.repository';
import { PrismaPurchaseOrderRepository } from '../src/infrastructure/inbound/prisma-purchase-order.repository';
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';
import { PrismaStockTransferRepository } from '../src/infrastructure/transfer/prisma-stock-transfer.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('deactivation guard (integration)', () => {
  const prisma = new PrismaService();
  const categories = new PrismaCategoryRepository(prisma);
  const products = new PrismaProductRepository(prisma);
  const locations = new PrismaLocationRepository(prisma);
  const purchaseOrders = new PrismaPurchaseOrderRepository(prisma);
  const transfers = new PrismaStockTransferRepository(prisma);
  const createCategory = new CreateCategoryUseCase(categories);
  const createWarehouse = new CreateWarehouseUseCase(
    new PrismaWarehouseRepository(prisma),
  );
  const createSupplier = new CreateSupplierUseCase(
    new PrismaSupplierRepository(prisma),
  );
  const createCustomer = new CreateCustomerUseCase(
    new PrismaCustomerRepository(prisma),
  );
  const createLocation = new CreateLocationUseCase(locations);
  const updateLocation = new UpdateLocationUseCase(locations);
  const createProduct = new CreateProductUseCase(products);
  const updateProduct = new UpdateProductUseCase(products);
  const createPurchaseOrder = new CreatePurchaseOrderUseCase(purchaseOrders);
  const submitPurchaseOrder = new SubmitPurchaseOrderUseCase(purchaseOrders);
  const cancelPurchaseOrder = new CancelPurchaseOrderUseCase(purchaseOrders);
  const recordGoodsReceipt = new RecordGoodsReceiptUseCase(
    new PrismaGoodsReceiptRepository(prisma),
  );
  const adjust = new RecordAdjustmentUseCase(
    new PrismaStockLedgerRepository(prisma),
  );
  const createTransfer = new CreateTransferUseCase(transfers);
  const dispatchTransfer = new DispatchTransferUseCase(transfers);

  const runId = `dg-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Manager };
  let categoryId = '';
  let warehouseId = '';
  let supplierId = '';
  let seq = 0;

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@deactivation-guard.test`,
        passwordHash: 'unused',
        fullName: 'Deactivation guard',
        role: 'Manager',
      },
    });
    actor.userId = user.id;
    categoryId = (
      await createCategory.execute(
        { code: code('CAT'), name: 'Guard category' },
        actor,
      )
    ).id;
    warehouseId = (
      await createWarehouse.execute(
        { code: code('WH'), name: 'Guard warehouse' },
        actor,
      )
    ).id;
    supplierId = (
      await createSupplier.execute(
        { code: code('SUP'), name: 'Guard supplier' },
        actor,
      )
    ).id;
    await createCustomer.execute(
      { code: code('CUS'), name: 'Guard customer' },
      actor,
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('rejects a product that still has on-hand stock', async () => {
    const product = await makeProduct('on-hand');
    const bin = await makeBin('on-hand');
    await putStock(product.id, bin.id, '5');

    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toMatchObject({
      code: 'PRODUCT_HAS_STOCK',
      details: { onHand: '5.0000', reserved: '0.0000', inTransit: '0.0000' },
    });
    await expectStillActive('product', product.id);
  });

  it('rejects a product that still has reserved stock', async () => {
    const product = await makeProduct('reserved');
    const bin = await makeBin('reserved');
    await putStock(product.id, bin.id, '4', '2');

    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toBeInstanceOf(ProductHasStockError);
    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toMatchObject({
      details: { onHand: '4.0000', reserved: '2.0000', inTransit: '0.0000' },
    });
  });

  it('rejects a product that only has in-transit stock', async () => {
    const product = await makeProduct('transit');
    const source = await makeBin('transit-from');
    const destination = await makeBin('transit-to');
    await putStock(product.id, source.id, '3');
    await dispatch(product.id, source.id, destination.id, '3');

    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toMatchObject({
      code: 'PRODUCT_HAS_STOCK',
      details: { onHand: '0.0000', reserved: '0.0000', inTransit: '3.0000' },
    });
  });

  it('sums stock and in-transit quantities across bins and lines', async () => {
    const product = await makeProduct('sum');
    const keptA = await makeBin('sum-a');
    const keptB = await makeBin('sum-b');
    const movingA = await makeBin('sum-move-a');
    const movingB = await makeBin('sum-move-b');
    const destA = await makeBin('sum-dest-a');
    const destB = await makeBin('sum-dest-b');
    await putStock(product.id, keptA.id, '2');
    await putStock(product.id, keptB.id, '3');
    await putStock(product.id, movingA.id, '1');
    await putStock(product.id, movingB.id, '1.5');
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: warehouseId,
      lines: [
        {
          productId: product.id,
          fromLocationId: movingA.id,
          toLocationId: destA.id,
          quantity: '1',
        },
        {
          productId: product.id,
          fromLocationId: movingB.id,
          toLocationId: destB.id,
          quantity: '1.5',
        },
      ],
      actor,
      idempotencyKey: key(),
    });
    await dispatchTransfer.execute(created.transfer.id, actor);

    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toMatchObject({
      details: { onHand: '5.0000', reserved: '0.0000', inTransit: '2.5000' },
    });
  });

  it('rejects a product on a partially received purchase order once stock is gone', async () => {
    const product = await makeProduct('partial-po');
    const bin = await makeBin('partial-po');
    const order = await openOrder(product.id, '4');
    await receive(order, bin.id, '1');
    await adjust.execute({
      productId: product.id,
      locationId: bin.id,
      quantityDelta: '-1',
      reasonCode: 'LOST',
      actor,
      idempotencyKey: key(),
    });

    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toMatchObject({
      code: 'PRODUCT_HAS_OPEN_PURCHASE_ORDERS',
      details: { count: 1, purchaseOrderIds: [order.id] },
    });
  });

  it('rejects a product on an ordered purchase order that has not been received', async () => {
    const product = await makeProduct('ordered-po');
    const order = await openOrder(product.id, '2');

    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toBeInstanceOf(ProductHasOpenPurchaseOrdersError);
    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toMatchObject({
      details: { count: 1, purchaseOrderIds: [order.id] },
    });
  });

  it('allows deactivation when the only purchase orders are draft, cancelled, or fully received', async () => {
    const draftProduct = await makeProduct('draft-po');
    await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId: draftProduct.id, orderedQty: '1' }],
      actor,
      idempotencyKey: key(),
    });
    await updateProduct.execute(
      { id: draftProduct.id, isActive: false },
      actor,
    );

    const cancelledProduct = await makeProduct('cancelled-po');
    const cancelled = await openOrder(cancelledProduct.id, '1');
    await cancelPurchaseOrder.execute(cancelled.id, actor);
    await updateProduct.execute(
      { id: cancelledProduct.id, isActive: false },
      actor,
    );

    const receivedProduct = await makeProduct('received-po');
    const bin = await makeBin('received-po');
    const received = await openOrder(receivedProduct.id, '2');
    await receive(received, bin.id, '2');
    await adjust.execute({
      productId: receivedProduct.id,
      locationId: bin.id,
      quantityDelta: '-2',
      reasonCode: 'LOST',
      actor,
      idempotencyKey: key(),
    });
    const updated = await updateProduct.execute(
      { id: receivedProduct.id, isActive: false },
      actor,
    );
    expect(updated.isActive).toBe(false);
  });

  it('reports stock ahead of an open purchase order', async () => {
    const product = await makeProduct('stock-and-po');
    const bin = await makeBin('stock-and-po');
    await putStock(product.id, bin.id, '1');
    await openOrder(product.id, '1');

    await expect(
      updateProduct.execute({ id: product.id, isActive: false }, actor),
    ).rejects.toBeInstanceOf(ProductHasStockError);
  });

  it('rejects a bin that still holds stock and sums every product in it', async () => {
    const bin = await makeBin('holds');
    const first = await makeProduct('holds-a');
    const second = await makeProduct('holds-b');
    await putStock(first.id, bin.id, '1');
    await putStock(second.id, bin.id, '2.5000', '1');

    await expect(
      updateLocation.execute({ id: bin.id, isActive: false }, actor),
    ).rejects.toMatchObject({
      code: 'LOCATION_HAS_STOCK',
      details: { onHand: '3.5000', reserved: '1.0000', inTransit: '0.0000' },
    });
    await expectStillActive('location', bin.id);
  });

  it('rejects a bin that is the destination of an in-transit line', async () => {
    const product = await makeProduct('dest');
    const source = await makeBin('dest-from');
    const destination = await makeBin('dest-to');
    await putStock(product.id, source.id, '3');
    await dispatch(product.id, source.id, destination.id, '3');

    await expect(
      updateLocation.execute({ id: destination.id, isActive: false }, actor),
    ).rejects.toMatchObject({
      code: 'LOCATION_HAS_STOCK',
      details: { onHand: '0.0000', reserved: '0.0000', inTransit: '3.0000' },
    });
  });

  it('allows deactivating a bin that is only the source of an in-transit line', async () => {
    const product = await makeProduct('source-only');
    const source = await makeBin('source-only-from');
    const destination = await makeBin('source-only-to');
    await putStock(product.id, source.id, '3');
    await dispatch(product.id, source.id, destination.id, '3');

    const updated = await updateLocation.execute(
      { id: source.id, isActive: false },
      actor,
    );
    expect(updated.isActive).toBe(false);
  });

  it('allows deactivation when every balance row is zero and writes the audit change', async () => {
    const product = await makeProduct('zeros');
    const bin = await makeBin('zeros');
    await putStock(product.id, bin.id, '0');

    const updated = await updateProduct.execute(
      { id: product.id, isActive: false },
      actor,
    );
    expect(updated.isActive).toBe(false);
    const rows = await productAudits(product.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].before).toMatchObject({ isActive: true });
    expect(rows[0].after).toMatchObject({ isActive: false });

    const closed = await updateLocation.execute(
      { id: bin.id, isActive: false },
      actor,
    );
    expect(closed.isActive).toBe(false);
  });

  it('treats a repeated deactivation of an inactive product as a no-op', async () => {
    const product = await makeProduct('legacy');
    const bin = await makeBin('legacy');
    await prisma.product.update({
      where: { id: product.id },
      data: { isActive: false },
    });
    await putStock(product.id, bin.id, '4');

    const updated = await updateProduct.execute(
      { id: product.id, isActive: false },
      actor,
    );
    expect(updated.isActive).toBe(false);
  });

  it('still updates other fields while stock is present', async () => {
    const product = await makeProduct('rename');
    const bin = await makeBin('rename');
    await putStock(product.id, bin.id, '1');

    const renamed = await updateProduct.execute(
      { id: product.id, name: 'Renamed' },
      actor,
    );
    expect(renamed.name).toBe('Renamed');
    expect(renamed.isActive).toBe(true);

    const reactivated = await updateProduct.execute(
      { id: product.id, isActive: true },
      actor,
    );
    expect(reactivated.isActive).toBe(true);
  });

  it('rolls back every field and writes no audit when deactivation is rejected', async () => {
    const product = await makeProduct('rollback');
    const bin = await makeBin('rollback');
    await putStock(product.id, bin.id, '1');
    const before = await productAudits(product.id);

    await expect(
      updateProduct.execute(
        { id: product.id, isActive: false, name: 'Should not stick' },
        actor,
      ),
    ).rejects.toBeInstanceOf(ProductHasStockError);

    const row = await prisma.product.findUniqueOrThrow({
      where: { id: product.id },
    });
    expect(row.name).toBe('rollback');
    expect(row.isActive).toBe(true);
    expect(await productAudits(product.id)).toHaveLength(before.length);
  });

  it('guards deactivation on the category and parent paths too', async () => {
    const product = await makeProduct('category-path');
    const bin = await makeBin('category-path');
    await putStock(product.id, bin.id, '1');
    const other = await createCategory.execute(
      { code: code('CAT'), name: 'Other category' },
      actor,
    );
    await expect(
      updateProduct.execute(
        { id: product.id, isActive: false, categoryId: other.id },
        actor,
      ),
    ).rejects.toBeInstanceOf(ProductHasStockError);

    const parent = await makeBin('parent');
    const child = await makeBin('child');
    await putStock(product.id, child.id, '1');
    await expect(
      updateLocation.execute(
        { id: child.id, isActive: false, parentLocationId: parent.id },
        actor,
      ),
    ).rejects.toBeInstanceOf(LocationHasStockError);
    const row = await prisma.location.findUniqueOrThrow({
      where: { id: child.id },
    });
    expect(row.parentLocationId).toBeNull();
    expect(row.isActive).toBe(true);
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

  function putStock(
    productId: string,
    locationId: string,
    onHand: string,
    reserved = '0',
  ) {
    return prisma.stockBalance.create({
      data: {
        productId,
        locationId,
        onHand: new Prisma.Decimal(onHand),
        reserved: new Prisma.Decimal(reserved),
      },
    });
  }

  async function dispatch(
    productId: string,
    fromLocationId: string,
    toLocationId: string,
    quantity: string,
  ) {
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: warehouseId,
      lines: [{ productId, fromLocationId, toLocationId, quantity }],
      actor,
      idempotencyKey: key(),
    });
    await dispatchTransfer.execute(created.transfer.id, actor);
  }

  async function openOrder(
    productId: string,
    orderedQty: string,
  ): Promise<PurchaseOrder> {
    const created = await createPurchaseOrder.execute({
      supplierId,
      lines: [{ productId, orderedQty }],
      actor,
      idempotencyKey: key(),
    });
    return submitPurchaseOrder.execute(created.order.id, actor);
  }

  async function receive(
    order: PurchaseOrder,
    locationId: string,
    qty: string,
  ) {
    await recordGoodsReceipt.execute({
      purchaseOrderId: order.id,
      lines: [
        {
          purchaseOrderLineId: order.lines[0].id,
          locationId,
          quantityReceived: qty,
        },
      ],
      actor,
      idempotencyKey: key(),
    });
  }

  function productAudits(entityId: string) {
    return prisma.auditLog.findMany({
      where: { entityId, action: 'PRODUCT_UPDATED' },
      orderBy: { occurredAt: 'asc' },
    });
  }

  async function expectStillActive(kind: 'product' | 'location', id: string) {
    const row =
      kind === 'product'
        ? await prisma.product.findUniqueOrThrow({ where: { id } })
        : await prisma.location.findUniqueOrThrow({ where: { id } });
    expect(row.isActive).toBe(true);
  }
});
