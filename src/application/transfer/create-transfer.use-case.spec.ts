import {
  LocationNotFoundError,
  ProductNotFoundError,
  WarehouseNotFoundError,
} from '../../domain/master-data/master-data.errors';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import {
  LocationInactiveError,
  ProductInactiveError,
  TransferConcurrencyConflictError,
  TransferInvalidInputError,
  WarehouseInactiveError,
} from '../../domain/transfer/transfer.errors';
import { CreateTransferUseCase } from './create-transfer.use-case';
import type { StockTransferRepositoryPort } from './ports/stock-transfer.repository.port';

const transfer: StockTransfer = {
  id: 'tr1',
  number: 'TR-000001',
  fromWarehouseId: 'w1',
  toWarehouseId: 'w2',
  status: 'DRAFT',
  note: null,
  createdByUserId: 'u1',
  dispatchedByUserId: null,
  dispatchedAt: null,
  receivedByUserId: null,
  receivedAt: null,
  cancelledByUserId: null,
  cancelledAt: null,
  createdAt: new Date('2026-12-04T00:00:00.000Z'),
  updatedAt: new Date('2026-12-04T00:00:00.000Z'),
  lines: [
    {
      id: 'line1',
      lineNumber: 1,
      productId: 'p1',
      productSku: 'SKU-1',
      fromLocationId: 'l1',
      fromLocationCode: 'A-01',
      toLocationId: 'l2',
      toLocationCode: 'B-01',
      quantity: '3.0000',
    },
  ],
};

describe('CreateTransferUseCase', () => {
  const transfers: jest.Mocked<StockTransferRepositoryPort> = {
    findByIdempotency: jest.fn(),
    create: jest.fn(),
  };
  const useCase = new CreateTransferUseCase(transfers);

  beforeEach(() => jest.clearAllMocks());

  it('returns the original transfer when the same user repeats the key', async () => {
    transfers.findByIdempotency.mockResolvedValue(transfer);

    const actual = await useCase.execute({
      fromWarehouseId: 'other-from',
      toWarehouseId: 'other-to',
      lines: [
        {
          productId: 'other-product',
          fromLocationId: 'other-from-bin',
          toLocationId: 'other-to-bin',
          quantity: '1.0000',
        },
      ],
      createdByUserId: 'u1',
      idempotencyKey: ' key-1 ',
    });

    expect(actual).toEqual({ replayed: true, transfer });
    expect(transfers.create).not.toHaveBeenCalled();
    expect(transfers.findByIdempotency).toHaveBeenCalledWith('u1', 'key-1');
  });

  it('creates a draft with trimmed ids and a positive decimal quantity', async () => {
    transfers.findByIdempotency.mockResolvedValue(null);
    transfers.create.mockResolvedValue({
      ok: true,
      replayed: false,
      transfer,
    });

    const actual = await useCase.execute({
      fromWarehouseId: ' w1 ',
      toWarehouseId: ' w2 ',
      note: ' Rebalance ',
      lines: [
        {
          productId: ' p1 ',
          fromLocationId: ' l1 ',
          toLocationId: ' l2 ',
          quantity: '3',
        },
      ],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
    });

    expect(transfers.create).toHaveBeenCalledWith({
      fromWarehouseId: 'w1',
      toWarehouseId: 'w2',
      note: 'Rebalance',
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
      lines: [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l2',
          quantity: '3.0000',
        },
      ],
    });
    expect(actual).toEqual({ replayed: false, transfer });
  });

  it('treats a blank note as null', async () => {
    transfers.findByIdempotency.mockResolvedValue(null);
    transfers.create.mockResolvedValue({
      ok: true,
      replayed: false,
      transfer,
    });

    await useCase.execute({
      fromWarehouseId: 'w1',
      toWarehouseId: 'w2',
      note: '   ',
      lines: [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l2',
          quantity: '1.0000',
        },
      ],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
    });

    expect(transfers.create).toHaveBeenCalledWith(
      expect.objectContaining({ note: null }),
    );
  });

  it('rejects a repeated product and source bin on the same transfer', async () => {
    await expect(
      useCase.execute({
        fromWarehouseId: 'w1',
        toWarehouseId: 'w2',
        lines: [
          {
            productId: 'p1',
            fromLocationId: 'l1',
            toLocationId: 'l2',
            quantity: '1.0000',
          },
          {
            productId: 'p1',
            fromLocationId: 'l1',
            toLocationId: 'l3',
            quantity: '2.0000',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(TransferInvalidInputError);
    expect(transfers.create).not.toHaveBeenCalled();
    expect(transfers.findByIdempotency).not.toHaveBeenCalled();
  });

  it('allows the same product from two different source bins', async () => {
    transfers.findByIdempotency.mockResolvedValue(null);
    transfers.create.mockResolvedValue({
      ok: true,
      replayed: false,
      transfer,
    });

    await useCase.execute({
      fromWarehouseId: 'w1',
      toWarehouseId: 'w2',
      lines: [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l9',
          quantity: '1.0000',
        },
        {
          productId: 'p1',
          fromLocationId: 'l2',
          toLocationId: 'l9',
          quantity: '2.0000',
        },
      ],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
    });

    expect(transfers.create).toHaveBeenCalled();
  });

  it('rejects an empty line list, a same-bin move, and a bad quantity', async () => {
    const cases = [
      [],
      [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l1',
          quantity: '1.0000',
        },
      ],
      [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l2',
          quantity: '0',
        },
      ],
      [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l2',
          quantity: '-1',
        },
      ],
      [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l2',
          quantity: 'abc',
        },
      ],
      [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l2',
          quantity: '1.00000',
        },
      ],
    ];

    for (const lines of cases) {
      await expect(
        useCase.execute({
          fromWarehouseId: 'w1',
          toWarehouseId: 'w2',
          lines,
          createdByUserId: 'u1',
          idempotencyKey: 'key-1',
        }),
      ).rejects.toBeInstanceOf(TransferInvalidInputError);
    }
    expect(transfers.create).not.toHaveBeenCalled();
    expect(transfers.findByIdempotency).not.toHaveBeenCalled();
  });

  it('rejects a blank key, an oversized key, a long note, and blank ids', async () => {
    await expect(
      useCase.execute(validBody({ idempotencyKey: '   ' })),
    ).rejects.toBeInstanceOf(TransferInvalidInputError);
    await expect(
      useCase.execute(validBody({ idempotencyKey: 'k'.repeat(129) })),
    ).rejects.toBeInstanceOf(TransferInvalidInputError);
    await expect(
      useCase.execute(validBody({ note: 'n'.repeat(501) })),
    ).rejects.toBeInstanceOf(TransferInvalidInputError);
    await expect(
      useCase.execute(validBody({ fromWarehouseId: ' ' })),
    ).rejects.toBeInstanceOf(TransferInvalidInputError);
    await expect(
      useCase.execute(validBody({ toWarehouseId: ' ' })),
    ).rejects.toBeInstanceOf(TransferInvalidInputError);
    await expect(
      useCase.execute(
        validBody({
          lines: [
            {
              productId: ' ',
              fromLocationId: 'l1',
              toLocationId: 'l2',
              quantity: '1.0000',
            },
          ],
        }),
      ),
    ).rejects.toBeInstanceOf(TransferInvalidInputError);
    expect(transfers.create).not.toHaveBeenCalled();
    expect(transfers.findByIdempotency).not.toHaveBeenCalled();
  });

  it('maps missing, inactive, and wrong-warehouse failures', async () => {
    transfers.findByIdempotency.mockResolvedValue(null);

    transfers.create.mockResolvedValueOnce({
      ok: false,
      reason: 'warehouse_not_found',
    });
    await expect(valid()).rejects.toBeInstanceOf(WarehouseNotFoundError);

    transfers.create.mockResolvedValueOnce({
      ok: false,
      reason: 'warehouse_inactive',
    });
    await expect(valid()).rejects.toBeInstanceOf(WarehouseInactiveError);

    transfers.create.mockResolvedValueOnce({
      ok: false,
      reason: 'product_not_found',
    });
    await expect(valid()).rejects.toBeInstanceOf(ProductNotFoundError);

    transfers.create.mockResolvedValueOnce({
      ok: false,
      reason: 'product_inactive',
    });
    await expect(valid()).rejects.toBeInstanceOf(ProductInactiveError);

    transfers.create.mockResolvedValueOnce({
      ok: false,
      reason: 'location_not_found',
    });
    await expect(valid()).rejects.toBeInstanceOf(LocationNotFoundError);

    transfers.create.mockResolvedValueOnce({
      ok: false,
      reason: 'location_inactive',
    });
    await expect(valid()).rejects.toBeInstanceOf(LocationInactiveError);

    transfers.create.mockResolvedValueOnce({
      ok: false,
      reason: 'location_wrong_warehouse',
    });
    await expect(valid()).rejects.toBeInstanceOf(TransferInvalidInputError);
  });

  it('accepts a 500-character note and a 128-character key', async () => {
    transfers.findByIdempotency.mockResolvedValue(null);
    transfers.create.mockResolvedValue({
      ok: true,
      replayed: false,
      transfer,
    });
    const note = 'n'.repeat(500);

    await useCase.execute(validBody({ note, idempotencyKey: 'k'.repeat(128) }));

    expect(transfers.create).toHaveBeenCalledWith(
      expect.objectContaining({
        note,
        idempotencyKey: 'k'.repeat(128),
      }),
    );
  });

  it('treats a missing note as null', async () => {
    transfers.findByIdempotency.mockResolvedValue(null);
    transfers.create.mockResolvedValue({
      ok: true,
      replayed: false,
      transfer,
    });

    await useCase.execute(validBody());

    expect(transfers.create).toHaveBeenCalledWith(
      expect.objectContaining({ note: null }),
    );
  });

  it('treats a lost idempotency race as a concurrency conflict', async () => {
    transfers.findByIdempotency.mockResolvedValue(null);
    transfers.create.mockResolvedValue({
      ok: false,
      reason: 'idempotency_lost',
    });

    await expect(valid()).rejects.toBeInstanceOf(
      TransferConcurrencyConflictError,
    );
  });

  function validBody(
    overrides: Partial<Parameters<CreateTransferUseCase['execute']>[0]> = {},
  ) {
    return {
      fromWarehouseId: 'w1',
      toWarehouseId: 'w2',
      lines: [
        {
          productId: 'p1',
          fromLocationId: 'l1',
          toLocationId: 'l2',
          quantity: '1.0000',
        },
      ],
      createdByUserId: 'u1',
      idempotencyKey: 'key-1',
      ...overrides,
    };
  }

  function valid() {
    return useCase.execute(validBody());
  }
});
