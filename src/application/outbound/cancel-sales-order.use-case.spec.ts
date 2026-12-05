import { Role } from '../../domain/auth/role';
import {
  OutboundInvalidTransitionError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { SalesOrder } from '../../domain/outbound/sales-order';
import { CancelSalesOrderUseCase } from './cancel-sales-order.use-case';
import type { SalesOrderTransitionPort } from './ports/sales-order.repository.port';

const actor = { userId: 'u1', role: Role.Staff };

function salesOrder(status: SalesOrder['status']): SalesOrder {
  return {
    id: 'so1',
    number: 'SO-000001',
    customerId: 'c1',
    warehouseId: 'w1',
    status,
    requestedShipAt: null,
    createdByUserId: 'u1',
    createdAt: new Date('2026-12-03T00:00:00.000Z'),
    updatedAt: new Date('2026-12-03T00:00:00.000Z'),
    lines: [
      {
        id: 'line1',
        lineNumber: 1,
        productId: 'p1',
        orderedQty: '3.0000',
      },
    ],
  };
}

describe('CancelSalesOrderUseCase', () => {
  const orders: jest.Mocked<SalesOrderTransitionPort> = {
    findById: jest.fn(),
    confirmIfDraft: jest.fn(),
    cancelIfAllowed: jest.fn(),
  };
  const useCase = new CancelSalesOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it.each(['DRAFT', 'CONFIRMED'] as const)(
    'cancels from %s',
    async (status) => {
      orders.findById.mockResolvedValue(salesOrder(status));
      orders.cancelIfAllowed.mockResolvedValue(salesOrder('CANCELLED'));

      const actual = await useCase.execute('so1', actor);

      expect(actual.status).toBe('CANCELLED');
      expect(orders.cancelIfAllowed).toHaveBeenCalledWith('so1', actor);
    },
  );

  it('throws not found for an unknown id', async () => {
    orders.findById.mockResolvedValue(null);

    await expect(useCase.execute('soX', actor)).rejects.toBeInstanceOf(
      SalesOrderNotFoundError,
    );
    expect(orders.cancelIfAllowed).not.toHaveBeenCalled();
  });

  it.each(['ALLOCATED', 'PICKED'] as const)(
    'cancels from %s and asks the repository to release',
    async (status) => {
      orders.findById.mockResolvedValue(salesOrder(status));
      orders.cancelIfAllowed.mockResolvedValue(salesOrder('CANCELLED'));

      const actual = await useCase.execute('so1', actor);

      expect(actual.status).toBe('CANCELLED');
      expect(orders.cancelIfAllowed).toHaveBeenCalledWith('so1', actor);
    },
  );

  it.each(['SHIPPED', 'CANCELLED'] as const)(
    'rejects cancel from %s without writing',
    async (status) => {
      orders.findById.mockResolvedValue(salesOrder(status));

      await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
        OutboundInvalidTransitionError,
      );
      expect(orders.cancelIfAllowed).not.toHaveBeenCalled();
    },
  );

  it('maps a lost race to an invalid transition', async () => {
    orders.findById.mockResolvedValue(salesOrder('DRAFT'));
    orders.cancelIfAllowed.mockResolvedValue(null);

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
  });
});
