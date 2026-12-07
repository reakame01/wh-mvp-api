import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import {
  InvalidStockInputError,
  StockAdjustmentAlreadyReversedError,
  StockAdjustmentNotReversibleError,
  StockIdempotencyMismatchError,
  StockInsufficientError,
  StockMovementNotFoundError,
  StockNoVarianceError,
} from '../../../domain/stock/stock.errors';
import { StockExceptionFilter } from './stock-exception.filter';

describe('StockExceptionFilter', () => {
  const filter = new StockExceptionFilter();

  function hostWithResponse() {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
      }),
    } as unknown as ArgumentsHost;
    return { host, status, json };
  }

  it('maps invalid input to 400 and insufficient to 409', () => {
    const { host, status, json } = hostWithResponse();
    filter.catch(new InvalidStockInputError('bad'), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'STOCK_INVALID_INPUT' }),
    );

    filter.catch(new StockInsufficientError(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
  });

  it.each([
    ['STOCK_NO_VARIANCE', new StockNoVarianceError()],
    ['STOCK_IDEMPOTENCY_MISMATCH', new StockIdempotencyMismatchError()],
  ])('maps %s to 409', (code, error) => {
    const { host, status, json } = hostWithResponse();
    filter.catch(error, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code }));
  });

  it('maps a missing movement to 404', () => {
    const { host, status, json } = hostWithResponse();
    filter.catch(new StockMovementNotFoundError(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'STOCK_MOVEMENT_NOT_FOUND' }),
    );
  });

  it.each([
    [
      'STOCK_ADJUSTMENT_NOT_REVERSIBLE',
      new StockAdjustmentNotReversibleError(),
    ],
    [
      'STOCK_ADJUSTMENT_ALREADY_REVERSED',
      new StockAdjustmentAlreadyReversedError(),
    ],
  ])('maps %s to 409', (code, error) => {
    const { host, status, json } = hostWithResponse();
    filter.catch(error, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code }));
  });
});
