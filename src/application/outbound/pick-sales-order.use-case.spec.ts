import { Role } from '../../domain/auth/role';
import {
  OutboundInvalidTransitionError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { SalesOrder } from '../../domain/outbound/sales-order';
import { PickSalesOrderUseCase } from './pick-sales-order.use-case';
import type { SalesOrderFulfilmentPort } from './ports/sales-order.repository.port';

const actor = { userId: 'u1', role: Role.Staff };

function order(status: SalesOrder['status']): SalesOrder {
  return {
    id: 'so1',
    number: 'SO-000001',
    customerId: 'c1',
    warehouseId: 'w1',
    status,
    requestedShipAt: null,
    createdByUserId: 'u1',
    createdAt: new Date('2026-12-04T00:00:00.000Z'),
    updatedAt: new Date('2026-12-04T00:00:00.000Z'),
    lines: [
      {
        id: 'line1',
        lineNumber: 1,
        productId: 'p1',
        orderedQty: '2.0000',
      },
    ],
  };
}

describe('PickSalesOrderUseCase', () => {
  const orders: jest.Mocked<SalesOrderFulfilmentPort> = {
    findById: jest.fn(),
    pickIfAllocated: jest.fn(),
    shipIfPicked: jest.fn(),
  };
  const useCase = new PickSalesOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('throws not found for an unknown id without picking', async () => {
    orders.findById.mockResolvedValue(null);

    await expect(useCase.execute('soX', actor)).rejects.toBeInstanceOf(
      SalesOrderNotFoundError,
    );
    expect(orders.pickIfAllocated).not.toHaveBeenCalled();
  });

  it('rejects a status other than ALLOCATED without picking', async () => {
    orders.findById.mockResolvedValue(order('CONFIRMED'));

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
    expect(orders.pickIfAllocated).not.toHaveBeenCalled();
  });

  it('maps a lost race to an invalid transition', async () => {
    orders.findById.mockResolvedValue(order('ALLOCATED'));
    orders.pickIfAllocated.mockResolvedValue(null);

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
  });

  it('returns the picked order', async () => {
    const picked = order('PICKED');
    orders.findById.mockResolvedValue(order('ALLOCATED'));
    orders.pickIfAllocated.mockResolvedValue(picked);

    await expect(useCase.execute('so1', actor)).resolves.toEqual(picked);
    expect(orders.pickIfAllocated).toHaveBeenCalledWith('so1', actor);
  });
});
