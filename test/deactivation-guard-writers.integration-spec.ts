import { Prisma } from '@prisma/client';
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
import { RecordAdjustmentUseCase } from '../src/application/stock/record-adjustment.use-case';
import { CreateTransferUseCase } from '../src/application/transfer/create-transfer.use-case';
import { DispatchTransferUseCase } from '../src/application/transfer/dispatch-transfer.use-case';
import { ReceiveTransferUseCase } from '../src/application/transfer/receive-transfer.use-case';
import { Role } from '../src/domain/auth/role';
import type { PurchaseOrder } from '../src/domain/inbound/purchase-order';
import {
  LocationInactiveForReceiptError,
  ProductInactiveForReceiptError,
} from '../src/domain/inbound/inbound.errors';
import { ProductInactiveError as OutboundProductInactiveError } from '../src/domain/outbound/outbound.errors';
import {
  LocationInactiveForStockError,
  ProductInactiveForStockError,
} from '../src/domain/stock/stock.errors';
import { LocationInactiveError } from '../src/domain/transfer/transfer.errors';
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
import { PrismaStockLedgerRepository } from '../src/infrastructure/stock/prisma-stock-ledger.repository';
import { PrismaStockTransferRepository } from '../src/infrastructure/transfer/prisma-stock-transfer.repository';

describe('deactivation guard writers (integration)', () => {
  const prisma = new PrismaService();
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
  const adjust = new RecordAdjustmentUseCase(
    new PrismaStockLedgerRepository(prisma),
  );
  const createTransfer = new CreateTransferUseCase(transfers);
  const dispatchTransfer = new DispatchTransferUseCase(transfers);
  const receiveTransfer = new ReceiveTransferUseCase(transfers);
  const createSalesOrder = new CreateSalesOrderUseCase(salesOrders);
  const confirmSalesOrder = new ConfirmSalesOrderUseCase(salesOrders);
  const allocateSalesOrder = new AllocateSalesOrderUseCase(salesOrders);

  const runId = `dgw-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Manager };
  let categoryId = '';
  let warehouseId = '';
  let supplierId = '';
  let customerId = '';
  let seq = 0;

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@deactivation-writers.test`,
        passwordHash: 'unused',
        fullName: 'Deactivation writers',
        role: 'Manager',
      },
    });
    actor.userId = user.id;
    categoryId = (
      await new CreateCategoryUseCase(
        new PrismaCategoryRepository(prisma),
      ).execute({ code: code('CAT'), name: 'Writers' }, actor)
    ).id;
    warehouseId = (
      await new CreateWarehouseUseCase(
        new PrismaWarehouseRepository(prisma),
      ).execute({ code: code('WH'), name: 'Writers' }, actor)
    ).id;
    supplierId = (
      await new CreateSupplierUseCase(
        new PrismaSupplierRepository(prisma),
      ).execute({ code: code('SUP'), name: 'Writers' }, actor)
    ).id;
    customerId = (
      await new CreateCustomerUseCase(
        new PrismaCustomerRepository(prisma),
      ).execute({ code: code('CUS'), name: 'Writers' }, actor)
    ).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('still rejects a goods receipt into an inactive bin or of an inactive product', async () => {
    const product = await makeProduct('grn');
    const closedBin = await makeBin('grn-closed');
    const openBin = await makeBin('grn-open');
    await updateLocation.execute({ id: closedBin.id, isActive: false }, actor);
    const order = await openOrder(product.id, '2');

    await expect(
      recordGoodsReceipt.execute({
        purchaseOrderId: order.id,
        lines: [
          {
            purchaseOrderLineId: order.lines[0].id,
            locationId: closedBin.id,
            quantityReceived: '1',
          },
        ],
        actor,
        idempotencyKey: key(),
      }),
    ).rejects.toBeInstanceOf(LocationInactiveForReceiptError);

    await prisma.product.update({
      where: { id: product.id },
      data: { isActive: false },
    });
    await expect(
      recordGoodsReceipt.execute({
        purchaseOrderId: order.id,
        lines: [
          {
            purchaseOrderLineId: order.lines[0].id,
            locationId: openBin.id,
            quantityReceived: '1',
          },
        ],
        actor,
        idempotencyKey: key(),
      }),
    ).rejects.toBeInstanceOf(ProductInactiveForReceiptError);
  });

  it('still rejects an adjustment of an inactive product or bin', async () => {
    const product = await makeProduct('adjust');
    const bin = await makeBin('adjust');
    await updateProduct.execute({ id: product.id, isActive: false }, actor);
    await expect(
      adjust.execute({
        productId: product.id,
        locationId: bin.id,
        quantityDelta: '1',
        reasonCode: 'FOUND',
        actor,
        idempotencyKey: key(),
      }),
    ).rejects.toBeInstanceOf(ProductInactiveForStockError);

    const active = await makeProduct('adjust-bin');
    await updateLocation.execute({ id: bin.id, isActive: false }, actor);
    await expect(
      adjust.execute({
        productId: active.id,
        locationId: bin.id,
        quantityDelta: '1',
        reasonCode: 'FOUND',
        actor,
        idempotencyKey: key(),
      }),
    ).rejects.toBeInstanceOf(LocationInactiveForStockError);
  });

  it('rejects dispatch when the destination bin was deactivated after create', async () => {
    const product = await makeProduct('dispatch');
    const source = await makeBin('dispatch-from');
    const destination = await makeBin('dispatch-to');
    await putStock(product.id, source.id, '4');
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: warehouseId,
      lines: [
        {
          productId: product.id,
          fromLocationId: source.id,
          toLocationId: destination.id,
          quantity: '2',
        },
      ],
      actor,
      idempotencyKey: key(),
    });
    await updateLocation.execute(
      { id: destination.id, isActive: false },
      actor,
    );

    await expect(
      dispatchTransfer.execute(created.transfer.id, actor),
    ).rejects.toBeInstanceOf(LocationInactiveError);

    const transfer = await prisma.stockTransfer.findUniqueOrThrow({
      where: { id: created.transfer.id },
      include: { lines: true },
    });
    expect(transfer.status).toBe('DRAFT');
    const posted = await prisma.stockMovement.count({
      where: {
        type: 'TRANSFER_OUT',
        stockTransferLineId: { in: transfer.lines.map((line) => line.id) },
      },
    });
    expect(posted).toBe(0);
  });

  it('still receives an in-transit transfer into a bin or product closed afterwards', async () => {
    const product = await makeProduct('receive-bin');
    const source = await makeBin('receive-from');
    const destination = await makeBin('receive-to');
    await putStock(product.id, source.id, '2');
    const toBin = await dispatchAll(product.id, source.id, destination.id, '2');
    await prisma.location.update({
      where: { id: destination.id },
      data: { isActive: false },
    });
    const received = await receiveTransfer.execute(toBin, actor);
    expect(received.status).toBe('RECEIVED');
    const balance = await prisma.stockBalance.findUniqueOrThrow({
      where: {
        productId_locationId: {
          productId: product.id,
          locationId: destination.id,
        },
      },
    });
    expect(balance.onHand.toFixed(4)).toBe('2.0000');

    const other = await makeProduct('receive-product');
    const from = await makeBin('receive-product-from');
    const to = await makeBin('receive-product-to');
    await putStock(other.id, from.id, '1');
    const toProduct = await dispatchAll(other.id, from.id, to.id, '1');
    await prisma.product.update({
      where: { id: other.id },
      data: { isActive: false },
    });
    const landed = await receiveTransfer.execute(toProduct, actor);
    expect(landed.status).toBe('RECEIVED');
  });

  it('still rejects allocation of an inactive product', async () => {
    const product = await makeProduct('allocate');
    const created = await createSalesOrder.execute({
      customerId,
      warehouseId,
      lines: [{ productId: product.id, orderedQty: '1' }],
      actor,
      idempotencyKey: key(),
    });
    await confirmSalesOrder.execute(created.order.id, actor);
    await updateProduct.execute({ id: product.id, isActive: false }, actor);

    await expect(
      allocateSalesOrder.execute(created.order.id, actor),
    ).rejects.toBeInstanceOf(OutboundProductInactiveError);
    expect(
      await prisma.stockAllocation.count({
        where: { salesOrderId: created.order.id },
      }),
    ).toBe(0);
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

  function putStock(productId: string, locationId: string, onHand: string) {
    return prisma.stockBalance.create({
      data: {
        productId,
        locationId,
        onHand: new Prisma.Decimal(onHand),
        reserved: new Prisma.Decimal(0),
      },
    });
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

  async function dispatchAll(
    productId: string,
    fromLocationId: string,
    toLocationId: string,
    quantity: string,
  ): Promise<string> {
    const created = await createTransfer.execute({
      fromWarehouseId: warehouseId,
      toWarehouseId: warehouseId,
      lines: [{ productId, fromLocationId, toLocationId, quantity }],
      actor,
      idempotencyKey: key(),
    });
    await dispatchTransfer.execute(created.transfer.id, actor);
    return created.transfer.id;
  }
});
