import { SalesOrderNotFoundError } from '../../domain/outbound/outbound.errors';
import type { SalesOrder } from '../../domain/outbound/sales-order';
import { GetSalesOrderUseCase } from './get-sales-order.use-case';
import type { SalesOrderQueryPort } from './ports/sales-order.repository.port';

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
  lines: [],
};

describe('GetSalesOrderUseCase', () => {
  const orders: jest.Mocked<SalesOrderQueryPort> = {
    findById: jest.fn(),
    list: jest.fn(),
  };
  const useCase = new GetSalesOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('returns the sales order when found', async () => {
    orders.findById.mockResolvedValue(order);

    await expect(useCase.execute('so1')).resolves.toEqual(order);
    expect(orders.findById).toHaveBeenCalledWith('so1');
  });

  it('throws not found for an unknown id', async () => {
    orders.findById.mockResolvedValue(null);

    await expect(useCase.execute('soX')).rejects.toBeInstanceOf(
      SalesOrderNotFoundError,
    );
  });
});
