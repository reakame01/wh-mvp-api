import { PurchaseOrderNotFoundError } from '../../domain/inbound/inbound.errors';
import type { PurchaseOrder } from '../../domain/inbound/purchase-order';
import { GetPurchaseOrderUseCase } from './get-purchase-order.use-case';
import type { PurchaseOrderQueryPort } from './ports/purchase-order.repository.port';

const order: PurchaseOrder = {
  id: 'po1',
  number: 'PO-000001',
  supplierId: 's1',
  status: 'DRAFT',
  expectedAt: null,
  createdByUserId: 'u1',
  createdAt: new Date('2026-12-02T00:00:00.000Z'),
  updatedAt: new Date('2026-12-02T00:00:00.000Z'),
  lines: [
    {
      id: 'line1',
      lineNumber: 1,
      productId: 'p1',
      orderedQty: '10.0000',
      receivedQty: '0.0000',
    },
  ],
};

describe('GetPurchaseOrderUseCase', () => {
  const orders: jest.Mocked<PurchaseOrderQueryPort> = {
    findById: jest.fn(),
    list: jest.fn(),
  };
  const useCase = new GetPurchaseOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('returns the header and lines', async () => {
    orders.findById.mockResolvedValue(order);

    await expect(useCase.execute('po1')).resolves.toEqual(order);
    expect(order.lines[0].orderedQty).toBe('10.0000');
    expect(order.lines[0].receivedQty).toBe('0.0000');
  });

  it('rejects an unknown purchase order', async () => {
    orders.findById.mockResolvedValue(null);
    await expect(useCase.execute('missing')).rejects.toBeInstanceOf(
      PurchaseOrderNotFoundError,
    );
  });
});
