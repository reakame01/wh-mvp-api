import {
  StockAdjustmentAlreadyReversedError,
  StockAdjustmentNotReversibleError,
  StockIdempotencyMismatchError,
  StockInsufficientError,
  StockMovementNotFoundError,
  StockNoVarianceError,
} from './stock.errors';

describe('Stage 8 stock errors', () => {
  it('exposes STOCK_NO_VARIANCE', () => {
    const error = new StockNoVarianceError();
    expect(error.code).toBe('STOCK_NO_VARIANCE');
  });

  it('exposes STOCK_IDEMPOTENCY_MISMATCH', () => {
    const error = new StockIdempotencyMismatchError();
    expect(error.code).toBe('STOCK_IDEMPOTENCY_MISMATCH');
  });

  it('says insufficient when the result would fall below reserved', () => {
    const error = new StockInsufficientError();
    expect(error.code).toBe('STOCK_INSUFFICIENT');
    expect(error.message).toBe('Adjustment would leave on-hand below reserved');
  });

  it('exposes STOCK_MOVEMENT_NOT_FOUND', () => {
    const error = new StockMovementNotFoundError();
    expect(error.code).toBe('STOCK_MOVEMENT_NOT_FOUND');
    expect(error.message).toBe('Stock movement not found');
  });

  it('exposes STOCK_ADJUSTMENT_NOT_REVERSIBLE', () => {
    const error = new StockAdjustmentNotReversibleError();
    expect(error.code).toBe('STOCK_ADJUSTMENT_NOT_REVERSIBLE');
    expect(error.message).toBe('Only a plain adjustment can be reversed');
  });

  it('exposes STOCK_ADJUSTMENT_ALREADY_REVERSED', () => {
    const error = new StockAdjustmentAlreadyReversedError();
    expect(error.code).toBe('STOCK_ADJUSTMENT_ALREADY_REVERSED');
    expect(error.message).toBe('This adjustment has already been reversed');
  });
});
