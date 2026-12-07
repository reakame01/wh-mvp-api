import { StockMovementNotFoundError } from '../../domain/stock/stock.errors';
import type { StockMovement } from '../../domain/stock/stock-movement';
import { GetStockMovementUseCase } from './get-stock-movement.use-case';
import type { StockMovementReaderPort } from './ports/stock-movement-reader.port';

function movement(): StockMovement {
  return {
    id: 'm1',
    productId: 'p1',
    locationId: 'l1',
    type: 'ADJUSTMENT',
    quantityDelta: '-2.0000',
    reasonCode: 'LOST',
    note: null,
    countedQuantity: null,
    reversesMovementId: null,
    reversedByMovementId: 'r1',
    createdByUserId: 'u1',
    idempotencyKey: 'key-1',
    createdAt: new Date('2026-12-07T00:00:00.000Z'),
  };
}

describe('GetStockMovementUseCase', () => {
  const movements: jest.Mocked<StockMovementReaderPort> = {
    findMovementById: jest.fn(),
  };
  const useCase = new GetStockMovementUseCase(movements);

  beforeEach(() => jest.clearAllMocks());

  it('returns the stored movement when the id exists', async () => {
    const stored = movement();
    movements.findMovementById.mockResolvedValue(stored);

    await expect(useCase.execute('m1')).resolves.toBe(stored);
    expect(movements.findMovementById).toHaveBeenCalledWith('m1');
  });

  it('throws STOCK_MOVEMENT_NOT_FOUND when the id is unknown', async () => {
    movements.findMovementById.mockResolvedValue(null);

    await expect(useCase.execute('missing')).rejects.toBeInstanceOf(
      StockMovementNotFoundError,
    );
  });
});
