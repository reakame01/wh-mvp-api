import {
  CustomerNotFoundError,
  ProductNotFoundError,
  WarehouseNotFoundError,
} from '../../domain/master-data/master-data.errors';
import {
  CustomerInactiveError,
  OutboundConcurrencyConflictError,
  OutboundInvalidInputError,
  ProductInactiveError,
  WarehouseInactiveError,
} from '../../domain/outbound/outbound.errors';
import type { SalesOrder } from '../../domain/outbound/sales-order';
import { CreateSalesOrderUseCase } from './create-sales-order.use-case';
import type { SalesOrderRepositoryPort } from './ports/sales-order.repository.port';

const order: SalesOrder = {
  id: 'so1',
  number: 'SO-000001',
  customerId: 'c1',
  warehouseId: 'w1',
  status: 'DRAFT',
  requestedShipAt: null,
  createdByUserId: 'u1',
  createdAt: new Date('2026-12-03T00:00:00.000Z'),
  updatedAt: new Date('2026-12-03T00:00:00.000Z'),
  lines: [
    {
      id: 'line1',
      lineNumber: 1,
      productId: 'p1',
      orderedQty: '3.0000',
    },
  ],
};

describe('CreateSalesOrderUseCase', () => {
  const orders: jest.Mocked<SalesOrderRepositoryPort> = {
    findByIdempotency: jest.fn(),
    create: jest.fn(),
  };
  const useCase = new CreateSalesOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('returns the original sales order when the same user repeats the key', async () => {
    orders.findByIdempotency.mockResolvedValue(order);

    const actual = await useCase.execute({
      customerId: 'other-customer',
      warehouseId: 'other-warehouse',
      lines: [{ productId: 'other-product', orderedQty: '1.0000' }],
      createdByUserId: 'u1',
      idempotencyKey: ' key-1 ',
    });

    expect(actual).toEqual({ replayed: true, order });
    expect(orders.create).not.toHaveBeenCalled();
    expect(orders.findByIdempotency).toHaveBeenCalledWith('u1', 'key-1');
  });

  it('creates a draft with a positive decimal quantity', async () => {
    orders.findByIdempotency.mockResolvedValue(null);
    orders.create.mockResolvedValue({ ok: true, replayed: false, order });

    const actual = await useCase.execute({
      customerId: ' c1 ',
      warehouseId: ' w1 ',
      requestedShipAt: '2026-12-10T00:00:00.000Z',
      lines: [{ productId: ' p1 ', orderedQty: '3' }],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
    });

    expect(orders.create).toHaveBeenCalledWith({
      customerId: 'c1',
      warehouseId: 'w1',
      requestedShipAt: new Date('2026-12-10T00:00:00.000Z'),
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
      lines: [{ productId: 'p1', orderedQty: '3.0000' }],
    });
    expect(actual).toEqual({ replayed: false, order });
  });

  it('rejects a repeated product on the same sales order', async () => {
    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        lines: [
          { productId: 'p1', orderedQty: '1.0000' },
          { productId: 'p1', orderedQty: '2.0000' },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);
    expect(orders.create).not.toHaveBeenCalled();
  });

  it('rejects an empty line list, a non-positive quantity, and a bad decimal', async () => {
    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        lines: [],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);

    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        lines: [{ productId: 'p1', orderedQty: '0' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);

    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        lines: [{ productId: 'p1', orderedQty: '1.00000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);

    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        lines: [{ productId: 'p1', orderedQty: 'abc' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);
    expect(orders.create).not.toHaveBeenCalled();
  });

  it('maps missing and inactive customer, warehouse, and product failures', async () => {
    orders.findByIdempotency.mockResolvedValue(null);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'customer_not_found',
    });
    await expect(validInput()).rejects.toBeInstanceOf(CustomerNotFoundError);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'customer_inactive',
    });
    await expect(validInput()).rejects.toBeInstanceOf(CustomerInactiveError);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'warehouse_not_found',
    });
    await expect(validInput()).rejects.toBeInstanceOf(WarehouseNotFoundError);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'warehouse_inactive',
    });
    await expect(validInput()).rejects.toBeInstanceOf(WarehouseInactiveError);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'product_not_found',
    });
    await expect(validInput()).rejects.toBeInstanceOf(ProductNotFoundError);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'product_inactive',
    });
    await expect(validInput()).rejects.toBeInstanceOf(ProductInactiveError);
  });

  it('rejects a blank key, an oversized key, a bad date, and a negative quantity', async () => {
    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: '   ',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);

    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'k'.repeat(129),
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);

    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        requestedShipAt: 'not-a-date',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);

    await expect(
      useCase.execute({
        customerId: ' ',
        warehouseId: 'w1',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);

    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: ' ',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);

    await expect(
      useCase.execute({
        customerId: 'c1',
        warehouseId: 'w1',
        lines: [{ productId: 'p1', orderedQty: '-1' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(OutboundInvalidInputError);
    expect(orders.create).not.toHaveBeenCalled();
  });

  it('treats an empty requestedShipAt as null', async () => {
    orders.findByIdempotency.mockResolvedValue(null);
    orders.create.mockResolvedValue({ ok: true, replayed: false, order });

    await useCase.execute({
      customerId: 'c1',
      warehouseId: 'w1',
      requestedShipAt: '',
      lines: [{ productId: 'p1', orderedQty: '1.0000' }],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
    });

    expect(orders.create).toHaveBeenCalledWith(
      expect.objectContaining({ requestedShipAt: null }),
    );
  });

  it('treats a lost idempotency race as a concurrency conflict', async () => {
    orders.findByIdempotency.mockResolvedValue(null);
    orders.create.mockResolvedValue({ ok: false, reason: 'idempotency_lost' });

    await expect(validInput()).rejects.toBeInstanceOf(
      OutboundConcurrencyConflictError,
    );
  });

  function validInput() {
    return useCase.execute({
      customerId: 'c1',
      warehouseId: 'w1',
      lines: [{ productId: 'p1', orderedQty: '1.0000' }],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
    });
  }
});
