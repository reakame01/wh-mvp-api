import type { SalesOrderHeader } from '../../domain/outbound/sales-order';
import { ListSalesOrdersUseCase } from './list-sales-orders.use-case';
import type { SalesOrderQueryPort } from './ports/sales-order.repository.port';

describe('ListSalesOrdersUseCase', () => {
  const orders: jest.Mocked<SalesOrderQueryPort> = {
    findById: jest.fn(),
    list: jest.fn(),
  };
  const useCase = new ListSalesOrdersUseCase(orders);

  const header: SalesOrderHeader = {
    id: 'so1',
    number: 'SO-000001',
    customerId: 'c1',
    warehouseId: 'w1',
    status: 'DRAFT',
    requestedShipAt: null,
    createdByUserId: 'u1',
    createdAt: new Date('2026-12-03T00:00:00.000Z'),
    updatedAt: new Date('2026-12-03T00:00:00.000Z'),
  };

  beforeEach(() => jest.clearAllMocks());

  it('defaults to the first page and omits blank filters', async () => {
    orders.list.mockResolvedValue({ items: [header], total: 1 });

    const actual = await useCase.execute({
      customerId: '  ',
      warehouseId: '',
      search: '  ',
    });

    expect(orders.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      search: undefined,
      status: undefined,
      customerId: undefined,
      warehouseId: undefined,
      sort: undefined,
    });
    expect(actual.meta).toMatchObject({ page: 1, pageSize: 20, total: 1 });
  });

  it('caps pageSize at 100 and trims filters', async () => {
    orders.list.mockResolvedValue({ items: [], total: 0 });

    await useCase.execute({
      page: 2,
      pageSize: 500,
      status: 'CONFIRMED',
      customerId: ' c1 ',
      warehouseId: ' w1 ',
      search: ' SO-0000 ',
      sort: 'number:desc',
    });

    expect(orders.list).toHaveBeenCalledWith({
      page: 2,
      pageSize: 100,
      search: 'SO-0000',
      status: 'CONFIRMED',
      customerId: 'c1',
      warehouseId: 'w1',
      sort: 'number:desc',
    });
  });
});
