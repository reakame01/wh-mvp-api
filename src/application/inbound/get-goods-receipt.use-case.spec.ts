import { GoodsReceiptNotFoundError } from '../../domain/inbound/inbound.errors';
import type { GoodsReceipt } from './ports/goods-receipt.repository.port';
import { GetGoodsReceiptUseCase } from './get-goods-receipt.use-case';
import type { GoodsReceiptQueryPort } from './ports/goods-receipt.repository.port';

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

describe('GetGoodsReceiptUseCase', () => {
  const receipts: jest.Mocked<GoodsReceiptQueryPort> = {
    findById: jest.fn(),
    list: jest.fn(),
  };
  const useCase = new GetGoodsReceiptUseCase(receipts);

  beforeEach(() => jest.clearAllMocks());

  it('returns the header and lines', async () => {
    receipts.findById.mockResolvedValue(receipt);
    await expect(useCase.execute('grn1')).resolves.toEqual(receipt);
    expect(receipt.lines[0].quantityReceived).toBe('4.0000');
  });

  it('rejects an unknown goods receipt', async () => {
    receipts.findById.mockResolvedValue(null);
    await expect(useCase.execute('missing')).rejects.toBeInstanceOf(
      GoodsReceiptNotFoundError,
    );
  });
});
