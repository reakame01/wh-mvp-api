import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import {
  LocationInactiveError,
  ProductInactiveError,
  TransferConcurrencyConflictError,
  TransferInsufficientStockError,
  TransferInvalidInputError,
  TransferInvalidTransitionError,
  TransferNotFoundError,
  WarehouseInactiveError,
} from '../../../domain/transfer/transfer.errors';
import { TransferExceptionFilter } from './transfer-exception.filter';

describe('TransferExceptionFilter', () => {
  const filter = new TransferExceptionFilter();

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

  it('maps transfer failures to the specified HTTP status', () => {
    const cases = [
      [new TransferInvalidInputError('bad'), HttpStatus.BAD_REQUEST],
      [new TransferNotFoundError(), HttpStatus.NOT_FOUND],
      [new WarehouseInactiveError(), HttpStatus.CONFLICT],
      [new ProductInactiveError(), HttpStatus.CONFLICT],
      [new LocationInactiveError(), HttpStatus.CONFLICT],
      [new TransferInvalidTransitionError(), HttpStatus.CONFLICT],
      [new TransferConcurrencyConflictError(), HttpStatus.CONFLICT],
    ] as const;

    for (const [error, httpStatus] of cases) {
      const { host, status, json } = hostWithResponse();
      filter.catch(error, host);
      expect(status).toHaveBeenCalledWith(httpStatus);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ code: error.code }),
      );
    }
  });

  it('maps insufficient stock to 409', () => {
    const error = new TransferInsufficientStockError();
    const { host, status, json } = hostWithResponse();

    filter.catch(error, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'TRANSFER_INSUFFICIENT_STOCK' }),
    );
  });
});
