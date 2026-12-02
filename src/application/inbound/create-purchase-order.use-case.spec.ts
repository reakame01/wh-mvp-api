import {
  ProductNotFoundError,
  SupplierNotFoundError,
} from '../../domain/master-data/master-data.errors';
import {
  InboundConcurrencyConflictError,
  InboundInvalidInputError,
  ProductInactiveForInboundError,
  SupplierInactiveError,
} from '../../domain/inbound/inbound.errors';
import type { PurchaseOrder } from '../../domain/inbound/purchase-order';
import { CreatePurchaseOrderUseCase } from './create-purchase-order.use-case';
import type { PurchaseOrderRepositoryPort } from './ports/purchase-order.repository.port';

const order: PurchaseOrder = {
  id: 'po1',
  number: 'PO-000001',
  supplierId: 's1',
  status: 'DRAFT',
  expectedAt: null,
  createdByUserId: 'u1',
  createdAt: new Date('2026-12-02T00:00:00.000Z'),
  updatedAt: new Date('2026-12-02T00:00:00.000Z'),
  lines: [
    {
      id: 'line1',
      lineNumber: 1,
      productId: 'p1',
      orderedQty: '10.0000',
      receivedQty: '0.0000',
    },
  ],
};

describe('CreatePurchaseOrderUseCase', () => {
  const orders: jest.Mocked<PurchaseOrderRepositoryPort> = {
    findByIdempotency: jest.fn(),
    create: jest.fn(),
  };
  const useCase = new CreatePurchaseOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('returns the original purchase order when the same user repeats the key', async () => {
    orders.findByIdempotency.mockResolvedValue(order);

    const actual = await useCase.execute({
      supplierId: 'other-supplier',
      expectedAt: '2026-12-20T00:00:00.000Z',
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
      supplierId: ' s1 ',
      expectedAt: '2026-12-20T00:00:00.000Z',
      lines: [{ productId: ' p1 ', orderedQty: '10' }],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
    });

    expect(orders.create).toHaveBeenCalledWith({
      supplierId: 's1',
      expectedAt: new Date('2026-12-20T00:00:00.000Z'),
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
      lines: [{ productId: 'p1', orderedQty: '10.0000' }],
    });
    expect(actual).toEqual({ replayed: false, order });
  });

  it('rejects a repeated product on the same purchase order', async () => {
    await expect(
      useCase.execute({
        supplierId: 's1',
        lines: [
          { productId: 'p1', orderedQty: '1.0000' },
          { productId: 'p1', orderedQty: '2.0000' },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
    expect(orders.create).not.toHaveBeenCalled();
  });

  it('rejects an empty line list, a non-positive quantity, and a bad decimal', async () => {
    await expect(
      useCase.execute({
        supplierId: 's1',
        lines: [],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);

    await expect(
      useCase.execute({
        supplierId: 's1',
        lines: [{ productId: 'p1', orderedQty: '0' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);

    await expect(
      useCase.execute({
        supplierId: 's1',
        lines: [{ productId: 'p1', orderedQty: '1.00000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
  });

  it('maps inactive or missing supplier and product failures', async () => {
    orders.findByIdempotency.mockResolvedValue(null);
    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'supplier_not_found',
    });
    await expect(validInput()).rejects.toBeInstanceOf(SupplierNotFoundError);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'supplier_inactive',
    });
    await expect(validInput()).rejects.toBeInstanceOf(SupplierInactiveError);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'product_not_found',
    });
    await expect(validInput()).rejects.toBeInstanceOf(ProductNotFoundError);

    orders.create.mockResolvedValueOnce({
      ok: false,
      reason: 'product_inactive',
    });
    await expect(validInput()).rejects.toBeInstanceOf(
      ProductInactiveForInboundError,
    );
  });

  it('rejects a blank key, an oversized key, a bad date, and a negative quantity', async () => {
    await expect(
      useCase.execute({
        supplierId: 's1',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: '   ',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);

    await expect(
      useCase.execute({
        supplierId: 's1',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'k'.repeat(129),
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);

    await expect(
      useCase.execute({
        supplierId: 's1',
        expectedAt: 'not-a-date',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);

    await expect(
      useCase.execute({
        supplierId: ' ',
        lines: [{ productId: 'p1', orderedQty: '1.0000' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);

    await expect(
      useCase.execute({
        supplierId: 's1',
        lines: [{ productId: 'p1', orderedQty: '-1' }],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
    expect(orders.create).not.toHaveBeenCalled();
  });

  it('treats a lost idempotency race as a concurrency conflict', async () => {
    orders.findByIdempotency.mockResolvedValue(null);
    orders.create.mockResolvedValue({ ok: false, reason: 'idempotency_lost' });

    await expect(validInput()).rejects.toBeInstanceOf(
      InboundConcurrencyConflictError,
    );
  });

  it('returns the raced insert as a replay', async () => {
    orders.findByIdempotency.mockResolvedValue(null);
    orders.create.mockResolvedValue({ ok: true, replayed: true, order });

    const actual = await validInput();

    expect(actual.replayed).toBe(true);
    expect(actual.order.id).toBe('po1');
  });

  function validInput() {
    return useCase.execute({
      supplierId: 's1',
      lines: [{ productId: 'p1', orderedQty: '1.0000' }],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
    });
  }
});
