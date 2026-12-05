import { Role } from '../../domain/auth/role';
import {
  LocationInactiveError,
  ProductInactiveError,
  TransferInsufficientStockError,
  TransferInvalidTransitionError,
  TransferNotFoundError,
} from '../../domain/transfer/transfer.errors';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import { DispatchTransferUseCase } from './dispatch-transfer.use-case';
import type { StockTransferFulfilmentPort } from './ports/stock-transfer.repository.port';

const actor = { userId: 'u9', role: Role.Staff };

function transfer(status: StockTransfer['status']): StockTransfer {
  return {
    id: 'tr1',
    number: 'TR-000001',
    fromWarehouseId: 'w1',
    toWarehouseId: 'w2',
    status,
    note: null,
    createdByUserId: 'u1',
    dispatchedByUserId: status === 'DRAFT' ? null : 'u9',
    dispatchedAt:
      status === 'DRAFT' ? null : new Date('2026-12-04T01:00:00.000Z'),
    receivedByUserId: null,
    receivedAt: null,
    cancelledByUserId: null,
    cancelledAt: null,
    createdAt: new Date('2026-12-04T00:00:00.000Z'),
    updatedAt: new Date('2026-12-04T00:00:00.000Z'),
    lines: [],
  };
}

describe('DispatchTransferUseCase', () => {
  const transfers: jest.Mocked<StockTransferFulfilmentPort> = {
    findById: jest.fn(),
    dispatchIfDraft: jest.fn(),
    receiveIfInTransit: jest.fn(),
  };
  const useCase = new DispatchTransferUseCase(transfers);

  beforeEach(() => jest.clearAllMocks());

  it('dispatches a draft and records the caller', async () => {
    transfers.findById.mockResolvedValue(transfer('DRAFT'));
    transfers.dispatchIfDraft.mockResolvedValue({
      ok: true,
      transfer: transfer('IN_TRANSIT'),
    });

    const actual = await useCase.execute('tr1', actor);

    expect(actual.status).toBe('IN_TRANSIT');
    expect(transfers.dispatchIfDraft).toHaveBeenCalledWith('tr1', actor);
  });

  it('throws not found for an unknown id', async () => {
    transfers.findById.mockResolvedValue(null);

    await expect(useCase.execute('trX', actor)).rejects.toBeInstanceOf(
      TransferNotFoundError,
    );
    expect(transfers.dispatchIfDraft).not.toHaveBeenCalled();
  });

  it.each(['IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects dispatch from %s without writing',
    async (status) => {
      transfers.findById.mockResolvedValue(transfer(status));

      await expect(useCase.execute('tr1', actor)).rejects.toBeInstanceOf(
        TransferInvalidTransitionError,
      );
      expect(transfers.dispatchIfDraft).not.toHaveBeenCalled();
    },
  );

  it('maps a lost race to an invalid transition', async () => {
    transfers.findById.mockResolvedValue(transfer('DRAFT'));
    transfers.dispatchIfDraft.mockResolvedValue(null);

    await expect(useCase.execute('tr1', actor)).rejects.toBeInstanceOf(
      TransferInvalidTransitionError,
    );
  });

  it.each([
    ['product_inactive', ProductInactiveError],
    ['location_inactive', LocationInactiveError],
    ['insufficient', TransferInsufficientStockError],
  ] as const)('maps %s to its domain error', async (reason, error) => {
    transfers.findById.mockResolvedValue(transfer('DRAFT'));
    transfers.dispatchIfDraft.mockResolvedValue({ ok: false, reason });

    await expect(useCase.execute('tr1', actor)).rejects.toBeInstanceOf(error);
  });
});
