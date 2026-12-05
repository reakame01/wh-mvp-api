import { Role } from '../../domain/auth/role';
import {
  TransferInvalidTransitionError,
  TransferNotFoundError,
} from '../../domain/transfer/transfer.errors';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import { ReceiveTransferUseCase } from './receive-transfer.use-case';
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
    receivedByUserId: status === 'RECEIVED' ? 'u9' : null,
    receivedAt:
      status === 'RECEIVED' ? new Date('2026-12-04T02:00:00.000Z') : null,
    cancelledByUserId: null,
    cancelledAt: null,
    createdAt: new Date('2026-12-04T00:00:00.000Z'),
    updatedAt: new Date('2026-12-04T00:00:00.000Z'),
    lines: [],
  };
}

describe('ReceiveTransferUseCase', () => {
  const transfers: jest.Mocked<StockTransferFulfilmentPort> = {
    findById: jest.fn(),
    dispatchIfDraft: jest.fn(),
    receiveIfInTransit: jest.fn(),
  };
  const useCase = new ReceiveTransferUseCase(transfers);

  beforeEach(() => jest.clearAllMocks());

  it('receives an in-transit transfer and records the caller', async () => {
    transfers.findById.mockResolvedValue(transfer('IN_TRANSIT'));
    transfers.receiveIfInTransit.mockResolvedValue(transfer('RECEIVED'));

    const actual = await useCase.execute('tr1', actor);

    expect(actual.status).toBe('RECEIVED');
    expect(transfers.receiveIfInTransit).toHaveBeenCalledWith('tr1', actor);
  });

  it('throws not found for an unknown id', async () => {
    transfers.findById.mockResolvedValue(null);

    await expect(useCase.execute('trX', actor)).rejects.toBeInstanceOf(
      TransferNotFoundError,
    );
    expect(transfers.receiveIfInTransit).not.toHaveBeenCalled();
  });

  it.each(['DRAFT', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects receive from %s without writing',
    async (status) => {
      transfers.findById.mockResolvedValue(transfer(status));

      await expect(useCase.execute('tr1', actor)).rejects.toBeInstanceOf(
        TransferInvalidTransitionError,
      );
      expect(transfers.receiveIfInTransit).not.toHaveBeenCalled();
    },
  );

  it('maps a lost race to an invalid transition', async () => {
    transfers.findById.mockResolvedValue(transfer('IN_TRANSIT'));
    transfers.receiveIfInTransit.mockResolvedValue(null);

    await expect(useCase.execute('tr1', actor)).rejects.toBeInstanceOf(
      TransferInvalidTransitionError,
    );
  });
});
