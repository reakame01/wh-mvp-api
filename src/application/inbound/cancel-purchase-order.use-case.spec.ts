import { Role } from '../../domain/auth/role';
import {
  InboundInvalidTransitionError,
  PurchaseOrderNotFoundError,
} from '../../domain/inbound/inbound.errors';
import type { PurchaseOrder } from '../../domain/inbound/purchase-order';
import { CancelPurchaseOrderUseCase } from './cancel-purchase-order.use-case';
import type { PurchaseOrderTransitionPort } from './ports/purchase-order.repository.port';

const actor = { userId: 'u1', role: Role.Manager };

function order(status: PurchaseOrder['status']): PurchaseOrder {
  return {
    id: 'po1',
    number: 'PO-000001',
    supplierId: 's1',
    status,
    expectedAt: null,
    createdByUserId: 'u1',
    createdAt: new Date('2026-12-02T00:00:00.000Z'),
    updatedAt: new Date('2026-12-02T00:00:00.000Z'),
    lines: [],
  };
}

describe('CancelPurchaseOrderUseCase', () => {
  const orders: jest.Mocked<PurchaseOrderTransitionPort> = {
    findById: jest.fn(),
    hasGoodsReceipt: jest.fn(),
    submitIfDraft: jest.fn(),
    cancelIfAllowed: jest.fn(),
  };
  const useCase = new CancelPurchaseOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('cancels a DRAFT purchase order', async () => {
    orders.findById.mockResolvedValue(order('DRAFT'));
    orders.cancelIfAllowed.mockResolvedValue(order('CANCELLED'));

    const actual = await useCase.execute('po1', actor);

    expect(actual.status).toBe('CANCELLED');
    expect(orders.hasGoodsReceipt).not.toHaveBeenCalled();
  });

  it('cancels an ORDERED purchase order with no goods receipt', async () => {
    orders.findById.mockResolvedValue(order('ORDERED'));
    orders.hasGoodsReceipt.mockResolvedValue(false);
    orders.cancelIfAllowed.mockResolvedValue(order('CANCELLED'));

    const actual = await useCase.execute('po1', actor);

    expect(actual.status).toBe('CANCELLED');
    expect(orders.hasGoodsReceipt).toHaveBeenCalledWith('po1');
  });

  it('rejects cancel when an ORDERED purchase order already has a goods receipt', async () => {
    orders.findById.mockResolvedValue(order('ORDERED'));
    orders.hasGoodsReceipt.mockResolvedValue(true);

    await expect(useCase.execute('po1', actor)).rejects.toBeInstanceOf(
      InboundInvalidTransitionError,
    );
    expect(orders.cancelIfAllowed).not.toHaveBeenCalled();
  });

  it.each(['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects cancel from %s',
    async (status) => {
      orders.findById.mockResolvedValue(order(status));
      await expect(useCase.execute('po1', actor)).rejects.toBeInstanceOf(
        InboundInvalidTransitionError,
      );
    },
  );

  it('rejects cancel when the locked row no longer allows it', async () => {
    orders.findById.mockResolvedValue(order('DRAFT'));
    orders.cancelIfAllowed.mockResolvedValue(null);

    await expect(useCase.execute('po1', actor)).rejects.toBeInstanceOf(
      InboundInvalidTransitionError,
    );
  });

  it('rejects an unknown purchase order', async () => {
    orders.findById.mockResolvedValue(null);
    await expect(useCase.execute('missing', actor)).rejects.toBeInstanceOf(
      PurchaseOrderNotFoundError,
    );
  });
});
