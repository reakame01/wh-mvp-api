import { Role } from '../../domain/auth/role';
import {
  OutboundInvalidTransitionError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { SalesOrderShipment } from '../../domain/outbound/sales-order';
import { ShipSalesOrderUseCase } from './ship-sales-order.use-case';
import type { SalesOrderFulfilmentPort } from './ports/sales-order.repository.port';

const actor = { userId: 'u1', role: Role.Staff };
const shipper = { userId: 'u9', role: Role.Staff };

function shipment(status: SalesOrderShipment['status']): SalesOrderShipment {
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
    allocations: [
      {
        id: 'a1',
        salesOrderLineId: 'line1',
        lineNumber: 1,
        productId: 'p1',
        locationId: 'loc1',
        locationCode: 'A-01',
        quantity: '2.0000',
        status: 'CONSUMED',
        movementId: 'm1',
      },
    ],
  };
}

describe('ShipSalesOrderUseCase', () => {
  const orders: jest.Mocked<SalesOrderFulfilmentPort> = {
    findById: jest.fn(),
    pickIfAllocated: jest.fn(),
    shipIfPicked: jest.fn(),
  };
  const useCase = new ShipSalesOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('throws not found for an unknown id without shipping', async () => {
    orders.findById.mockResolvedValue(null);

    await expect(useCase.execute('soX', actor)).rejects.toBeInstanceOf(
      SalesOrderNotFoundError,
    );
    expect(orders.shipIfPicked).not.toHaveBeenCalled();
  });

  it('rejects a status other than PICKED without shipping', async () => {
    orders.findById.mockResolvedValue(shipment('ALLOCATED'));

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
    expect(orders.shipIfPicked).not.toHaveBeenCalled();
  });

  it('maps a lost race to an invalid transition', async () => {
    orders.findById.mockResolvedValue(shipment('PICKED'));
    orders.shipIfPicked.mockResolvedValue(null);

    await expect(useCase.execute('so1', actor)).rejects.toBeInstanceOf(
      OutboundInvalidTransitionError,
    );
  });

  it('returns the shipment and passes the actor', async () => {
    const shipped = shipment('SHIPPED');
    orders.findById.mockResolvedValue(shipment('PICKED'));
    orders.shipIfPicked.mockResolvedValue(shipped);

    await expect(useCase.execute('so1', shipper)).resolves.toEqual(shipped);
    expect(orders.shipIfPicked).toHaveBeenCalledWith('so1', shipper);
  });
});
