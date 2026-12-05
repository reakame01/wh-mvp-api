import { Role } from '../../domain/auth/role';
import {
  TransferInvalidTransitionError,
  TransferNotFoundError,
} from '../../domain/transfer/transfer.errors';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import { CancelTransferUseCase } from './cancel-transfer.use-case';
import type { StockTransferTransitionPort } from './ports/stock-transfer.repository.port';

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
    dispatchedByUserId: null,
    dispatchedAt: null,
    receivedByUserId: null,
    receivedAt: null,
    cancelledByUserId: status === 'CANCELLED' ? 'u1' : null,
    cancelledAt:
      status === 'CANCELLED' ? new Date('2026-12-04T01:00:00.000Z') : null,
    createdAt: new Date('2026-12-04T00:00:00.000Z'),
    updatedAt: new Date('2026-12-04T00:00:00.000Z'),
    lines: [],
  };
}

describe('CancelTransferUseCase', () => {
  const transfers: jest.Mocked<StockTransferTransitionPort> = {
    findById: jest.fn(),
    cancelIfDraft: jest.fn(),
  };
  const useCase = new CancelTransferUseCase(transfers);

  beforeEach(() => jest.clearAllMocks());

  it('cancels a draft and records the caller', async () => {
    transfers.findById.mockResolvedValue(transfer('DRAFT'));
    transfers.cancelIfDraft.mockResolvedValue(transfer('CANCELLED'));

    const actual = await useCase.execute('tr1', actor);

    expect(actual.status).toBe('CANCELLED');
    expect(transfers.cancelIfDraft).toHaveBeenCalledWith('tr1', actor);
  });

  it('throws not found for an unknown id', async () => {
    transfers.findById.mockResolvedValue(null);

    await expect(useCase.execute('trX', actor)).rejects.toBeInstanceOf(
      TransferNotFoundError,
    );
    expect(transfers.cancelIfDraft).not.toHaveBeenCalled();
  });

  it.each(['IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects cancel from %s without writing',
    async (status) => {
      transfers.findById.mockResolvedValue(transfer(status));

      await expect(useCase.execute('tr1', actor)).rejects.toBeInstanceOf(
        TransferInvalidTransitionError,
      );
      expect(transfers.cancelIfDraft).not.toHaveBeenCalled();
    },
  );

  it('maps a lost race to an invalid transition', async () => {
    transfers.findById.mockResolvedValue(transfer('DRAFT'));
    transfers.cancelIfDraft.mockResolvedValue(null);

    await expect(useCase.execute('tr1', actor)).rejects.toBeInstanceOf(
      TransferInvalidTransitionError,
    );
  });
});
