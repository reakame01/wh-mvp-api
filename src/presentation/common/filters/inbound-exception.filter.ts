import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { InboundError } from '../../../domain/inbound/inbound.errors';

const STATUS_BY_CODE: Record<string, number> = {
  INBOUND_INVALID_INPUT: HttpStatus.BAD_REQUEST,
  PURCHASE_ORDER_NOT_FOUND: HttpStatus.NOT_FOUND,
  SUPPLIER_INACTIVE: HttpStatus.CONFLICT,
  PRODUCT_INACTIVE: HttpStatus.CONFLICT,
  INBOUND_INVALID_TRANSITION: HttpStatus.CONFLICT,
  INBOUND_OVER_RECEIPT: HttpStatus.CONFLICT,
  PURCHASE_ORDER_LINE_NOT_FOUND: HttpStatus.NOT_FOUND,
  GOODS_RECEIPT_NOT_FOUND: HttpStatus.NOT_FOUND,
  LOCATION_INACTIVE: HttpStatus.CONFLICT,
  CONCURRENCY_CONFLICT: HttpStatus.CONFLICT,
};

@Catch(InboundError)
export class InboundExceptionFilter implements ExceptionFilter {
  catch(exception: InboundError, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const status =
      STATUS_BY_CODE[exception.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
    response.status(status).json({
      code: exception.code,
      message: exception.message,
    });
  }
}
