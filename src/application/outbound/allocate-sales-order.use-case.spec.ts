import { Role } from '../../domain/auth/role';
import {
  OutboundInsufficientStockError,
  OutboundInvalidTransitionError,
  ProductInactiveError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { SalesOrderWithAllocations } from '../../domain/outbound/sales-order';
import { AllocateSalesOrderUseCase } from './allocate-sales-order.use-case';
import type { SalesOrderAllocationPort } from './ports/sales-order.repository.port';

const actor = { userId: 'u1', role: Role.Staff };
const allocator = { userId: 'u9', role: Role.Staff };

function order(
  status: SalesOrderWithAllocations['status'],
): SalesOrderWithAllocations {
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
        orderedQty: '2.0000',
      },
    ],
    allocations: [],
  };
}

describe('AllocateSalesOrderUseCase', () => {
  const orders: jest.Mocked<SalesOrderAllocationPort> = {
    findById: jest.fn(),
    allocateIfConfirmed: jest.fn(),
  };
  const useCase = new AllocateSalesOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('throws not found for an unknown id without allocating', async () => {
    orders.findById.mockResolvedValue(null);

    await expect(useCase.execute('soX', actor)).rejects.toBeInstanceOf(
      SalesOrderNotFoundError,
    );
    expect(orders.allocateIfConfirmed).not.toHaveBeenCalled();
  });

  it('rejects a status other than CONFIRMED without allocating', async () => {
    orders.findById.mockResolvedValue(order('DRAFT'));

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
    expect(orders.allocateIfConfirmed).not.toHaveBeenCalled();
  });

  it('maps a lost race to an invalid transition', async () => {
    orders.findById.mockResolvedValue(order('CONFIRMED'));
    orders.allocateIfConfirmed.mockResolvedValue(null);

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
  });

  it('maps an inactive product', async () => {
    orders.findById.mockResolvedValue(order('CONFIRMED'));
    orders.allocateIfConfirmed.mockResolvedValue({
      ok: false,
      reason: 'product_inactive',
    });

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      ProductInactiveError,
    );
  });

  it('maps a shortage to insufficient stock', async () => {
    orders.findById.mockResolvedValue(order('CONFIRMED'));
    orders.allocateIfConfirmed.mockResolvedValue({
      ok: false,
      reason: 'insufficient',
    });

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInsufficientStockError,
    );
  });

  it('returns the allocated order', async () => {
    const allocated = order('ALLOCATED');
    orders.findById.mockResolvedValue(order('CONFIRMED'));
    orders.allocateIfConfirmed.mockResolvedValue({
      ok: true,
      order: allocated,
    });

    await expect(useCase.execute('so1', allocator)).resolves.toEqual(allocated);
    expect(orders.allocateIfConfirmed).toHaveBeenCalledWith('so1', allocator);
  });
});
