import type { StockTransferHeader } from '../../domain/transfer/stock-transfer';
import { ListTransfersUseCase } from './list-transfers.use-case';
import type { StockTransferQueryPort } from './ports/stock-transfer.repository.port';

describe('ListTransfersUseCase', () => {
  const transfers: jest.Mocked<StockTransferQueryPort> = {
    findById: jest.fn(),
    list: jest.fn(),
  };
  const useCase = new ListTransfersUseCase(transfers);

  const header: StockTransferHeader = {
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
  };

  beforeEach(() => jest.clearAllMocks());

  it('defaults to the first page and omits blank filters', async () => {
    transfers.list.mockResolvedValue({ items: [header], total: 1 });

    const actual = await useCase.execute({
      fromWarehouseId: '  ',
      toWarehouseId: '',
      productId: ' ',
      search: '  ',
    });

    expect(transfers.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      search: undefined,
      status: undefined,
      fromWarehouseId: undefined,
      toWarehouseId: undefined,
      productId: undefined,
      sort: undefined,
    });
    expect(actual.meta).toMatchObject({ page: 1, pageSize: 20, total: 1 });
  });

  it('caps pageSize at 100 and trims filters', async () => {
    transfers.list.mockResolvedValue({ items: [], total: 0 });

    await useCase.execute({
      page: 2,
      pageSize: 500,
      status: 'DRAFT',
      fromWarehouseId: ' w1 ',
      toWarehouseId: ' w2 ',
      productId: ' p1 ',
      search: ' TR-0000 ',
      sort: 'number:desc',
    });

    expect(transfers.list).toHaveBeenCalledWith({
      page: 2,
      pageSize: 100,
      search: 'TR-0000',
      status: 'DRAFT',
      fromWarehouseId: 'w1',
      toWarehouseId: 'w2',
      productId: 'p1',
      sort: 'number:desc',
    });
  });
});
