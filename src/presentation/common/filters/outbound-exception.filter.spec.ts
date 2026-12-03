import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import {
  CustomerInactiveError,
  OutboundConcurrencyConflictError,
  OutboundInvalidInputError,
  OutboundInvalidTransitionError,
  ProductInactiveError,
  SalesOrderNotFoundError,
  WarehouseInactiveError,
} from '../../../domain/outbound/outbound.errors';
import { OutboundExceptionFilter } from './outbound-exception.filter';

describe('OutboundExceptionFilter', () => {
  const filter = new OutboundExceptionFilter();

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

  it('maps outbound failures to the specified HTTP status', () => {
    const cases = [
      [new OutboundInvalidInputError('bad'), HttpStatus.BAD_REQUEST],
      [new SalesOrderNotFoundError(), HttpStatus.NOT_FOUND],
      [new CustomerInactiveError(), HttpStatus.CONFLICT],
      [new WarehouseInactiveError(), HttpStatus.CONFLICT],
      [new ProductInactiveError(), HttpStatus.CONFLICT],
      [new OutboundInvalidTransitionError(), HttpStatus.CONFLICT],
      [new OutboundConcurrencyConflictError(), HttpStatus.CONFLICT],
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
});
