import { Role } from '../../domain/auth/role';
import {
  LocationNotFoundError,
  ProductNotFoundError,
} from '../../domain/master-data/master-data.errors';
import {
  InvalidStockInputError,
  LocationInactiveForStockError,
  ProductInactiveForStockError,
  StockIdempotencyMismatchError,
  StockInsufficientError,
  StockNoVarianceError,
} from '../../domain/stock/stock.errors';
import { StockLedgerRepositoryPort } from './ports/stock-ledger.repository.port';
import { RecordAdjustmentUseCase } from './record-adjustment.use-case';

const actor = { userId: 'u1', role: Role.Staff };

const movement = {
  id: 'm1',
  productId: 'p1',
  locationId: 'l1',
  type: 'ADJUSTMENT' as const,
  quantityDelta: '5.0000',
  reasonCode: 'MISCOUNT' as const,
  note: 'aisle',
  createdByUserId: 'u1',
  idempotencyKey: 'key-1',
  createdAt: new Date(),
};

describe('RecordAdjustmentUseCase', () => {
  const ledger: jest.Mocked<StockLedgerRepositoryPort> = {
    findMovementByIdempotency: jest.fn(),
    persistAdjustment: jest.fn(),
    findBalance: jest.fn(),
    listBalances: jest.fn(),
    listMovements: jest.fn(),
  };
  const useCase = new RecordAdjustmentUseCase(ledger);

  beforeEach(() => jest.clearAllMocks());

  it('replays existing idempotency key without persisting', async () => {
    ledger.findMovementByIdempotency.mockResolvedValue(movement);

    const actual = await useCase.execute({
      productId: 'p1',
      locationId: 'l1',
      quantityDelta: '5',
      reasonCode: 'MISCOUNT',
      note: 'aisle',
      actor,
      idempotencyKey: ' key-1 ',
    });

    expect(actual).toEqual({ replayed: true, movement });
    expect(ledger.persistAdjustment).not.toHaveBeenCalled();
  });

  it('persists a new adjustment', async () => {
    ledger.findMovementByIdempotency.mockResolvedValue(null);
    ledger.persistAdjustment.mockResolvedValue({
      ok: true,
      replayed: false,
      movement,
    });

    const actual = await useCase.execute({
      productId: ' p1 ',
      locationId: 'l1',
      quantityDelta: '5.5',
      reasonCode: 'found',
      note: '  ',
      actor,
      idempotencyKey: 'key-2',
    });

    expect(ledger.persistAdjustment).toHaveBeenCalledWith({
      productId: 'p1',
      locationId: 'l1',
      quantityDelta: '5.5000',
      reasonCode: 'FOUND',
      note: null,
      actor,
      idempotencyKey: 'key-2',
    });
    expect(actual.replayed).toBe(false);
    expect(ledger.findMovementByIdempotency).toHaveBeenCalledWith(
      'u1',
      'key-2',
    );
  });

  it('rejects blank idempotency key and zero delta', async () => {
    await expect(
      useCase.execute({
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '1',
        reasonCode: 'LOST',
        actor,
        idempotencyKey: '  ',
      }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);

    await expect(
      useCase.execute({
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '0',
        reasonCode: 'LOST',
        actor,
        idempotencyKey: 'k',
      }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
  });

  it('maps persist failure reasons to domain errors', async () => {
    ledger.findMovementByIdempotency.mockResolvedValue(null);

    ledger.persistAdjustment.mockResolvedValue({
      ok: false,
      reason: 'product_not_found',
    });
    await expect(useCase.execute(baseInput())).rejects.toBeInstanceOf(
      ProductNotFoundError,
    );

    ledger.persistAdjustment.mockResolvedValue({
      ok: false,
      reason: 'location_not_found',
    });
    await expect(useCase.execute(baseInput())).rejects.toBeInstanceOf(
      LocationNotFoundError,
    );

    ledger.persistAdjustment.mockResolvedValue({
      ok: false,
      reason: 'product_inactive',
    });
    await expect(useCase.execute(baseInput())).rejects.toBeInstanceOf(
      ProductInactiveForStockError,
    );

    ledger.persistAdjustment.mockResolvedValue({
      ok: false,
      reason: 'location_inactive',
    });
    await expect(useCase.execute(baseInput())).rejects.toBeInstanceOf(
      LocationInactiveForStockError,
    );

    ledger.persistAdjustment.mockResolvedValue({
      ok: false,
      reason: 'insufficient',
    });
    await expect(useCase.execute(baseInput())).rejects.toBeInstanceOf(
      StockInsufficientError,
    );
  });
});

function baseInput() {
  return {
    productId: 'p1',
    locationId: 'l1',
    quantityDelta: '1',
    reasonCode: 'DAMAGED',
    actor,
    idempotencyKey: 'k',
  };
}

describe('RecordAdjustmentUseCase Stage 8 count and idempotency', () => {
  const ledger: jest.Mocked<StockLedgerRepositoryPort> = {
    findMovementByIdempotency: jest.fn(),
    persistAdjustment: jest.fn(),
    findBalance: jest.fn(),
    listBalances: jest.fn(),
    listMovements: jest.fn(),
  };
  const useCase = new RecordAdjustmentUseCase(ledger);

  beforeEach(() => jest.clearAllMocks());

  it('rejects both or neither quantity fields', async () => {
    await expect(
      useCase.execute({
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '1',
        countedQuantity: '1',
        reasonCode: 'MISCOUNT',
        actor,
        idempotencyKey: 'k',
      }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);

    await expect(
      useCase.execute({
        productId: 'p1',
        locationId: 'l1',
        reasonCode: 'MISCOUNT',
        actor,
        idempotencyKey: 'k',
      }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
  });

  it('persists a count adjustment without quantityDelta', async () => {
    ledger.findMovementByIdempotency.mockResolvedValue(null);
    ledger.persistAdjustment.mockResolvedValue({
      ok: true,
      replayed: false,
      movement: {
        ...movement,
        quantityDelta: '2.0000',
        countedQuantity: '12.0000',
      },
    });

    await useCase.execute({
      productId: 'p1',
      locationId: 'l1',
      countedQuantity: '12',
      reasonCode: 'MISCOUNT',
      actor,
      idempotencyKey: 'count-1',
    });

    expect(ledger.persistAdjustment).toHaveBeenCalledWith({
      productId: 'p1',
      locationId: 'l1',
      countedQuantity: '12.0000',
      reasonCode: 'MISCOUNT',
      note: null,
      actor,
      idempotencyKey: 'count-1',
    });
  });

  it('rejects a reserved idempotency key prefix without looking up', async () => {
    await expect(
      useCase.execute({
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '1',
        reasonCode: 'FOUND',
        actor,
        idempotencyKey: 'grn:abc',
      }),
    ).rejects.toBeInstanceOf(InvalidStockInputError);
    expect(ledger.findMovementByIdempotency).not.toHaveBeenCalled();
  });

  it('rejects a lookup replay when the body differs', async () => {
    ledger.findMovementByIdempotency.mockResolvedValue(movement);

    await expect(
      useCase.execute({
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '9',
        reasonCode: 'MISCOUNT',
        note: 'aisle',
        actor,
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(StockIdempotencyMismatchError);
    expect(ledger.persistAdjustment).not.toHaveBeenCalled();
  });

  it('rejects a P2002 replay when the body differs', async () => {
    ledger.findMovementByIdempotency.mockResolvedValue(null);
    ledger.persistAdjustment.mockResolvedValue({
      ok: true,
      replayed: true,
      movement,
    });

    await expect(
      useCase.execute({
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '9',
        reasonCode: 'MISCOUNT',
        note: 'aisle',
        actor,
        idempotencyKey: 'key-1',
      }),
    ).rejects.toBeInstanceOf(StockIdempotencyMismatchError);
  });

  it('maps no_variance to StockNoVarianceError', async () => {
    ledger.findMovementByIdempotency.mockResolvedValue(null);
    ledger.persistAdjustment.mockResolvedValue({
      ok: false,
      reason: 'no_variance',
    });

    await expect(
      useCase.execute({
        productId: 'p1',
        locationId: 'l1',
        countedQuantity: '10',
        reasonCode: 'MISCOUNT',
        actor,
        idempotencyKey: 'nv',
      }),
    ).rejects.toBeInstanceOf(StockNoVarianceError);
  });
});
