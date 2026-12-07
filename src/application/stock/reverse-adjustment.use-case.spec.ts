import { Role } from '../../domain/auth/role';
import {
  InvalidStockInputError,
  LocationInactiveForStockError,
  ProductInactiveForStockError,
  StockAdjustmentAlreadyReversedError,
  StockAdjustmentNotReversibleError,
  StockInsufficientError,
  StockMovementNotFoundError,
} from '../../domain/stock/stock.errors';
import type { StockMovement } from '../../domain/stock/stock-movement';
import type { StockReversalRepositoryPort } from './ports/stock-reversal.repository.port';
import { ReverseAdjustmentUseCase } from './reverse-adjustment.use-case';

const actor = { userId: 'u1', role: Role.Manager };

function movement(overrides: Partial<StockMovement> = {}): StockMovement {
  return {
    id: 'm1',
    productId: 'p1',
    locationId: 'l1',
    type: 'ADJUSTMENT',
    quantityDelta: '5.0000',
    reasonCode: 'FOUND',
    note: 'aisle',
    countedQuantity: null,
    reversesMovementId: null,
    reversedByMovementId: null,
    createdByUserId: 'u1',
    idempotencyKey: 'key-1',
    createdAt: new Date('2026-12-07T00:00:00.000Z'),
    ...overrides,
  };
}

describe('ReverseAdjustmentUseCase', () => {
  const reversals: jest.Mocked<StockReversalRepositoryPort> = {
    findMovementById: jest.fn(),
    persistReversal: jest.fn(),
  };
  const useCase = new ReverseAdjustmentUseCase(reversals);

  beforeEach(() => jest.clearAllMocks());

  it('rejects a missing, blank, or over-long note before reading', async () => {
    await expect(
      useCase.execute({ movementId: 'm1', actor }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
    await expect(
      useCase.execute({ movementId: 'm1', note: '   ', actor }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
    await expect(
      useCase.execute({ movementId: 'm1', note: 'a'.repeat(501), actor }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
    expect(reversals.findMovementById).not.toHaveBeenCalled();
  });

  it('returns not found when the movement does not exist', async () => {
    reversals.findMovementById.mockResolvedValue(null);
    await expect(
      useCase.execute({ movementId: 'missing', note: 'undo', actor }),
    ).rejects.toBeInstanceOf(StockMovementNotFoundError);
    expect(reversals.persistReversal).not.toHaveBeenCalled();
  });

  it.each([
    ['RECEIPT' as const, null],
    ['ISSUE' as const, null],
    ['TRANSFER_OUT' as const, null],
    ['TRANSFER_IN' as const, null],
    ['ADJUSTMENT' as const, 'm0'],
  ])(
    'rejects %s with reversesMovementId %p',
    async (type, reversesMovementId) => {
      reversals.findMovementById.mockResolvedValue(
        movement({ type, reversesMovementId }),
      );
      await expect(
        useCase.execute({ movementId: 'm1', note: 'undo', actor }),
      ).rejects.toBeInstanceOf(StockAdjustmentNotReversibleError);
      expect(reversals.persistReversal).not.toHaveBeenCalled();
    },
  );

  it('maps each persist rejection', async () => {
    reversals.findMovementById.mockResolvedValue(movement());
    const cases: Array<[string, new (...args: never[]) => Error]> = [
      ['already_reversed', StockAdjustmentAlreadyReversedError],
      ['product_inactive', ProductInactiveForStockError],
      ['location_inactive', LocationInactiveForStockError],
      ['insufficient', StockInsufficientError],
    ];
    for (const [reason, errorType] of cases) {
      reversals.persistReversal.mockResolvedValue({
        ok: false,
        reason: reason as 'already_reversed',
      });
      await expect(
        useCase.execute({ movementId: 'm1', note: 'undo', actor }),
      ).rejects.toBeInstanceOf(errorType);
    }
  });

  it('persists a trimmed note and returns the reversal', async () => {
    const original = movement();
    const reversal = movement({
      id: 'm2',
      quantityDelta: '-5.0000',
      note: 'Wrong bin',
      reversesMovementId: 'm1',
      idempotencyKey: 'reversal:m1',
    });
    reversals.findMovementById.mockResolvedValue(original);
    reversals.persistReversal.mockResolvedValue({
      ok: true,
      movement: reversal,
    });

    const actual = await useCase.execute({
      movementId: 'm1',
      note: '  Wrong bin  ',
      actor,
    });

    expect(reversals.persistReversal).toHaveBeenCalledWith({
      target: {
        id: 'm1',
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '5.0000',
        reasonCode: 'FOUND',
      },
      note: 'Wrong bin',
      actor,
    });
    expect(actual).toBe(reversal);
  });
});
