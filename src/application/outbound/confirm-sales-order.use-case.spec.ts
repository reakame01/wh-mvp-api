import { Role } from '../../domain/auth/role';
import {
  CustomerInactiveError,
  OutboundInvalidTransitionError,
  ProductInactiveError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { SalesOrder } from '../../domain/outbound/sales-order';
import { ConfirmSalesOrderUseCase } from './confirm-sales-order.use-case';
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

describe('ConfirmSalesOrderUseCase', () => {
  const orders: jest.Mocked<SalesOrderTransitionPort> = {
    findById: jest.fn(),
    confirmIfDraft: jest.fn(),
    cancelIfAllowed: jest.fn(),
  };
  const useCase = new ConfirmSalesOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('confirms a draft sales order', async () => {
    orders.findById.mockResolvedValue(salesOrder('DRAFT'));
    orders.confirmIfDraft.mockResolvedValue({
      ok: true,
      order: salesOrder('CONFIRMED'),
    });

    const actual = await useCase.execute('so1', actor);

    expect(actual.status).toBe('CONFIRMED');
    expect(orders.confirmIfDraft).toHaveBeenCalledWith('so1', actor);
  });

  it('throws not found for an unknown id', async () => {
    orders.findById.mockResolvedValue(null);

    await expect(useCase.execute('soX', actor)).rejects.toBeInstanceOf(
      SalesOrderNotFoundError,
    );
    expect(orders.confirmIfDraft).not.toHaveBeenCalled();
  });

  it('rejects confirm from a non-draft status without writing', async () => {
    orders.findById.mockResolvedValue(salesOrder('CONFIRMED'));

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
    expect(orders.confirmIfDraft).not.toHaveBeenCalled();
  });

  it('maps a lost race to an invalid transition', async () => {
    orders.findById.mockResolvedValue(salesOrder('DRAFT'));
    orders.confirmIfDraft.mockResolvedValue(null);

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
  });

  it('maps an inactive customer or product', async () => {
    orders.findById.mockResolvedValue(salesOrder('DRAFT'));
    orders.confirmIfDraft.mockResolvedValueOnce({
      ok: false,
      reason: 'customer_inactive',
    });

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      CustomerInactiveError,
    );

    orders.confirmIfDraft.mockResolvedValueOnce({
      ok: false,
      reason: 'product_inactive',
    });

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      ProductInactiveError,
    );
  });
});
