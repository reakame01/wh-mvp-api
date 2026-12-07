import {
  StockIdempotencyMismatchError,
  StockInsufficientError,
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
});
