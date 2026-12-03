import { SalesOrderNotFoundError } from '../../domain/outbound/outbound.errors';
import type { PickList } from '../../domain/outbound/sales-order';
import { GetPickListUseCase } from './get-pick-list.use-case';
import type { SalesOrderPickListPort } from './ports/sales-order.repository.port';

const pickList: PickList = {
  salesOrderId: 'so1',
  status: 'ALLOCATED',
  items: [
    {
      allocationId: 'a1',
      lineNumber: 1,
      productId: 'p1',
      sku: 'SKU-1',
      locationId: 'loc1',
      locationCode: 'A-01',
      quantity: '2.0000',
    },
  ],
};

describe('GetPickListUseCase', () => {
  const orders: jest.Mocked<SalesOrderPickListPort> = {
    findPickList: jest.fn(),
  };
  const useCase = new GetPickListUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('returns the pick list', async () => {
    orders.findPickList.mockResolvedValue(pickList);

    await expect(useCase.execute('so1')).resolves.toEqual(pickList);
    expect(orders.findPickList).toHaveBeenCalledWith('so1');
  });

  it('returns an empty list for a status that has nothing to pick', async () => {
    orders.findPickList.mockResolvedValue({
      salesOrderId: 'so1',
      status: 'CONFIRMED',
      items: [],
    });

    await expect(useCase.execute('so1')).resolves.toEqual({
      salesOrderId: 'so1',
      status: 'CONFIRMED',
      items: [],
    });
  });

  it('throws not found for an unknown id', async () => {
    orders.findPickList.mockResolvedValue(null);

    await expect(useCase.execute('soX')).rejects.toBeInstanceOf(
      SalesOrderNotFoundError,
    );
  });
});
