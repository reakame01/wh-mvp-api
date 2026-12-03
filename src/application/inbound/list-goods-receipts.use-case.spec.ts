import type { GoodsReceiptHeader } from './ports/goods-receipt.repository.port';
import { ListGoodsReceiptsUseCase } from './list-goods-receipts.use-case';
import type { GoodsReceiptQueryPort } from './ports/goods-receipt.repository.port';

const header: GoodsReceiptHeader = {
  id: 'grn1',
  number: 'GRN-000001',
  purchaseOrderId: 'po1',
  purchaseOrderStatus: 'PARTIALLY_RECEIVED',
  createdByUserId: 'u1',
  createdAt: new Date('2026-12-03T00:00:00.000Z'),
};

describe('ListGoodsReceiptsUseCase', () => {
  const receipts: jest.Mocked<GoodsReceiptQueryPort> = {
    findById: jest.fn(),
    list: jest.fn(),
  };
  const useCase = new ListGoodsReceiptsUseCase(receipts);

  beforeEach(() => jest.clearAllMocks());

  it('passes purchaseOrderId, search, and the normalized page to the repository', async () => {
    receipts.list.mockResolvedValue({ items: [header], total: 1 });

    const actual = await useCase.execute({
      purchaseOrderId: ' po1 ',
      search: ' 000001 ',
      page: 1,
      pageSize: 20,
      sort: 'number:asc',
    });

    expect(receipts.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      purchaseOrderId: 'po1',
      search: '000001',
      sort: 'number:asc',
    });
    expect(actual).toEqual({
      data: [header],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    expect(actual.data[0]).not.toHaveProperty('lines');
  });

  it('drops a blank search and uses the default page', async () => {
    receipts.list.mockResolvedValue({ items: [], total: 0 });

    const actual = await useCase.execute({
      search: '   ',
      purchaseOrderId: '  ',
      pageSize: 101,
    });

    expect(receipts.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 100,
      purchaseOrderId: undefined,
      search: undefined,
      sort: undefined,
    });
    expect(actual.meta).toEqual({
      page: 1,
      pageSize: 100,
      total: 0,
      totalPages: 0,
    });
  });
});
