import { Role } from '../../domain/auth/role';
import {
  InboundInvalidTransitionError,
  PurchaseOrderNotFoundError,
} from '../../domain/inbound/inbound.errors';
import type { PurchaseOrder } from '../../domain/inbound/purchase-order';
import type { PurchaseOrderTransitionPort } from './ports/purchase-order.repository.port';
import { SubmitPurchaseOrderUseCase } from './submit-purchase-order.use-case';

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

describe('SubmitPurchaseOrderUseCase', () => {
  const orders: jest.Mocked<PurchaseOrderTransitionPort> = {
    findById: jest.fn(),
    hasGoodsReceipt: jest.fn(),
    submitIfDraft: jest.fn(),
    cancelIfAllowed: jest.fn(),
  };
  const useCase = new SubmitPurchaseOrderUseCase(orders);

  beforeEach(() => jest.clearAllMocks());

  it('submits a DRAFT purchase order', async () => {
    orders.findById.mockResolvedValue(order('DRAFT'));
    orders.submitIfDraft.mockResolvedValue(order('ORDERED'));

    const actual = await useCase.execute('po1', actor);

    expect(actual.status).toBe('ORDERED');
    expect(orders.submitIfDraft).toHaveBeenCalledWith('po1', actor);
  });

  it('rejects a second submit', async () => {
    orders.findById.mockResolvedValue(order('ORDERED'));

    await expect(useCase.execute('po1', actor)).rejects.toBeInstanceOf(
      InboundInvalidTransitionError,
    );
    expect(orders.submitIfDraft).not.toHaveBeenCalled();
  });

  it.each(['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects submit from %s',
    async (status) => {
      orders.findById.mockResolvedValue(order(status));
      await expect(useCase.execute('po1', actor)).rejects.toBeInstanceOf(
        InboundInvalidTransitionError,
      );
    },
  );

  it('rejects submit when the row is no longer a draft', async () => {
    orders.findById.mockResolvedValue(order('DRAFT'));
    orders.submitIfDraft.mockResolvedValue(null);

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
