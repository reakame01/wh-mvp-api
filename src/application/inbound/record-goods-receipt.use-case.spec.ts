import {
  LocationNotFoundError,
  ProductNotFoundError,
} from '../../domain/master-data/master-data.errors';
import {
  InboundConcurrencyConflictError,
  InboundInvalidInputError,
  InboundInvalidTransitionError,
  InboundOverReceiptError,
  LocationInactiveForReceiptError,
  ProductInactiveForReceiptError,
  PurchaseOrderLineNotFoundError,
  PurchaseOrderNotFoundError,
} from '../../domain/inbound/inbound.errors';
import type { GoodsReceipt } from './ports/goods-receipt.repository.port';
import { RecordGoodsReceiptUseCase } from './record-goods-receipt.use-case';
import type { GoodsReceiptRepositoryPort } from './ports/goods-receipt.repository.port';

const receipt: GoodsReceipt = {
  id: 'grn1',
  number: 'GRN-000001',
  purchaseOrderId: 'po1',
  purchaseOrderStatus: 'PARTIALLY_RECEIVED',
  createdByUserId: 'u1',
  createdAt: new Date('2026-12-03T00:00:00.000Z'),
  lines: [
    {
      id: 'grn-line1',
      lineNumber: 1,
      purchaseOrderLineId: 'line1',
      productId: 'p1',
      locationId: 'loc1',
      quantityReceived: '4.0000',
    },
  ],
};

describe('RecordGoodsReceiptUseCase', () => {
  const receipts: jest.Mocked<GoodsReceiptRepositoryPort> = {
    findByIdempotency: jest.fn(),
    record: jest.fn(),
  };
  const useCase = new RecordGoodsReceiptUseCase(receipts);

  beforeEach(() => jest.clearAllMocks());

  it('returns the original goods receipt when the same user repeats the key', async () => {
    receipts.findByIdempotency.mockResolvedValue(receipt);

    const actual = await useCase.execute({
      purchaseOrderId: 'other-po',
      lines: [
        {
          purchaseOrderLineId: 'other-line',
          locationId: 'other-loc',
          quantityReceived: '1',
        },
      ],
      createdByUserId: 'u1',
      idempotencyKey: ' key-1 ',
    });

    expect(actual).toEqual({ replayed: true, receipt });
    expect(receipts.record).not.toHaveBeenCalled();
    expect(receipts.findByIdempotency).toHaveBeenCalledWith('u1', 'key-1');
  });

  it('rejects a purchase order line repeated in one receipt', async () => {
    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '1',
          },
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc2',
            quantityReceived: '1',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-dup',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
    expect(receipts.record).not.toHaveBeenCalled();
  });

  it('rejects a quantity that is not positive', async () => {
    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '0',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-zero',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
  });

  it('maps an over-receipt from the repository', async () => {
    receipts.findByIdempotency.mockResolvedValue(null);
    receipts.record.mockResolvedValue({ ok: false, reason: 'over_receipt' });

    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '9',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-over',
      }),
    ).rejects.toBeInstanceOf(InboundOverReceiptError);
  });

  it('maps an inactive location from the repository', async () => {
    receipts.findByIdempotency.mockResolvedValue(null);
    receipts.record.mockResolvedValue({
      ok: false,
      reason: 'location_inactive',
    });

    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '1',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-loc',
      }),
    ).rejects.toBeInstanceOf(LocationInactiveForReceiptError);
    expect(receipts.record).toHaveBeenCalled();
  });

  it('maps a missing location from the repository', async () => {
    receipts.findByIdempotency.mockResolvedValue(null);
    receipts.record.mockResolvedValue({
      ok: false,
      reason: 'location_not_found',
    });

    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'missing',
            quantityReceived: '1',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-missing-loc',
      }),
    ).rejects.toBeInstanceOf(LocationNotFoundError);
  });

  it('rejects a blank idempotency key', async () => {
    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '1',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: '   ',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
    expect(receipts.findByIdempotency).not.toHaveBeenCalled();
  });

  it('rejects an idempotency key longer than 128 characters', async () => {
    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '1',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'k'.repeat(129),
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
  });

  it('rejects an empty line list', async () => {
    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [],
        createdByUserId: 'u1',
        idempotencyKey: 'key-empty',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
  });

  it('rejects a quantity that is not a decimal string', async () => {
    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: 'abc',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-bad-qty',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
  });

  it('rejects a negative quantity', async () => {
    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '-1',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-neg',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
  });

  it('rejects a blank purchase order id', async () => {
    await expect(
      useCase.execute({
        purchaseOrderId: '  ',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '1',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: 'key-blank-po',
      }),
    ).rejects.toBeInstanceOf(InboundInvalidInputError);
  });

  it.each([
    ['purchase_order_not_found', PurchaseOrderNotFoundError],
    ['invalid_transition', InboundInvalidTransitionError],
    ['line_not_found', PurchaseOrderLineNotFoundError],
    ['product_inactive', ProductInactiveForReceiptError],
    ['product_not_found', ProductNotFoundError],
    ['idempotency_lost', InboundConcurrencyConflictError],
  ] as const)('maps %s from the repository', async (reason, errorType) => {
    receipts.findByIdempotency.mockResolvedValue(null);
    receipts.record.mockResolvedValue({ ok: false, reason });

    await expect(
      useCase.execute({
        purchaseOrderId: 'po1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '1',
          },
        ],
        createdByUserId: 'u1',
        idempotencyKey: `key-${reason}`,
      }),
    ).rejects.toBeInstanceOf(errorType);
  });
});
