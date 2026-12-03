import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import {
  GoodsReceiptNotFoundError,
  InboundConcurrencyConflictError,
  InboundInvalidInputError,
  InboundInvalidTransitionError,
  InboundOverReceiptError,
  LocationInactiveForReceiptError,
  ProductInactiveForInboundError,
  PurchaseOrderLineNotFoundError,
  PurchaseOrderNotFoundError,
  SupplierInactiveError,
} from '../../../domain/inbound/inbound.errors';
import { InboundExceptionFilter } from './inbound-exception.filter';

describe('InboundExceptionFilter', () => {
  const filter = new InboundExceptionFilter();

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

  it('maps inbound failures to the specified HTTP status', () => {
    const cases = [
      [new InboundInvalidInputError('bad'), HttpStatus.BAD_REQUEST],
      [new PurchaseOrderNotFoundError(), HttpStatus.NOT_FOUND],
      [new SupplierInactiveError(), HttpStatus.CONFLICT],
      [new ProductInactiveForInboundError(), HttpStatus.CONFLICT],
      [new InboundInvalidTransitionError(), HttpStatus.CONFLICT],
      [new InboundConcurrencyConflictError(), HttpStatus.CONFLICT],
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

  it('maps goods receipt failures to the specified HTTP status', () => {
    const cases = [
      [new InboundOverReceiptError(), HttpStatus.CONFLICT],
      [new PurchaseOrderLineNotFoundError(), HttpStatus.NOT_FOUND],
      [new GoodsReceiptNotFoundError(), HttpStatus.NOT_FOUND],
      [new LocationInactiveForReceiptError(), HttpStatus.CONFLICT],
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
