import { TransferNotFoundError } from '../../domain/transfer/transfer.errors';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import { GetTransferUseCase } from './get-transfer.use-case';
import type { StockTransferQueryPort } from './ports/stock-transfer.repository.port';

const transfer: StockTransfer = {
  id: 'tr1',
  number: 'TR-000001',
  fromWarehouseId: 'w1',
  toWarehouseId: 'w2',
  status: 'DRAFT',
  note: null,
  createdByUserId: 'u1',
  dispatchedByUserId: null,
  dispatchedAt: null,
  receivedByUserId: null,
  receivedAt: null,
  cancelledByUserId: null,
  cancelledAt: null,
  createdAt: new Date('2026-12-04T00:00:00.000Z'),
  updatedAt: new Date('2026-12-04T00:00:00.000Z'),
  lines: [],
};

describe('GetTransferUseCase', () => {
  const transfers: jest.Mocked<StockTransferQueryPort> = {
    findById: jest.fn(),
    list: jest.fn(),
  };
  const useCase = new GetTransferUseCase(transfers);

  beforeEach(() => jest.clearAllMocks());

  it('returns the transfer when found', async () => {
    transfers.findById.mockResolvedValue(transfer);

    await expect(useCase.execute('tr1')).resolves.toEqual(transfer);
    expect(transfers.findById).toHaveBeenCalledWith('tr1');
  });

  it('throws not found for an unknown id', async () => {
    transfers.findById.mockResolvedValue(null);

    await expect(useCase.execute('trX')).rejects.toBeInstanceOf(
      TransferNotFoundError,
    );
  });
});
