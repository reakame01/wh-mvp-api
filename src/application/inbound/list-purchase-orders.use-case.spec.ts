import type { PurchaseOrderHeader } from '../../domain/inbound/purchase-order';
import { ListPurchaseOrdersUseCase } from './list-purchase-orders.use-case';
import type { PurchaseOrderQueryPort } from './ports/purchase-order.repository.port';

const header: PurchaseOrderHeader = {
  id: 'po1',
  number: 'PO-000001',
  supplierId: 's1',
  status: 'ORDERED',
  expectedAt: null,
  createdByUserId: 'u1',
  createdAt: new Date('2026-12-02T00:00:00.000Z'),
  updatedAt: new Date('2026-12-02T00:00:00.000Z'),
};

describe('ListPurchaseOrdersUseCase', () => {
  const orders: jest.Mocked<PurchaseOrderQueryPort> = {
    findById: jest.fn(),
    list: jest.fn(),
  };
  const useCase = new ListPurchaseOrdersUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('passes status, search, and the normalized page to the repository', async () => {
    orders.list.mockResolvedValue({ items: [header], total: 1 });

    const actual = await useCase.execute({
      status: 'ORDERED',
      supplierId: ' s1 ',
      search: ' 000001 ',
      page: 1,
      pageSize: 20,
      sort: 'number:asc',
    });

    expect(orders.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      status: 'ORDERED',
      supplierId: 's1',
      search: '000001',
      sort: 'number:asc',
    });
    expect(actual).toEqual({
      data: [header],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    expect(actual.data[0]).not.toHaveProperty('lines');
  });

  it('defaults the page and omits a blank search', async () => {
    orders.list.mockResolvedValue({ items: [], total: 0 });

    const actual = await useCase.execute({ search: '   ' });

    expect(orders.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      status: undefined,
      supplierId: undefined,
      search: undefined,
      sort: undefined,
    });
    expect(actual.meta.totalPages).toBe(0);
  });
});
