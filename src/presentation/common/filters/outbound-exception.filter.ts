import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { OutboundError } from '../../../domain/outbound/outbound.errors';

const STATUS_BY_CODE: Record<string, number> = {
  OUTBOUND_INVALID_INPUT: HttpStatus.BAD_REQUEST,
  SALES_ORDER_NOT_FOUND: HttpStatus.NOT_FOUND,
  CUSTOMER_INACTIVE: HttpStatus.CONFLICT,
  WAREHOUSE_INACTIVE: HttpStatus.CONFLICT,
  PRODUCT_INACTIVE: HttpStatus.CONFLICT,
  OUTBOUND_INVALID_TRANSITION: HttpStatus.CONFLICT,
  OUTBOUND_INSUFFICIENT_STOCK: HttpStatus.CONFLICT,
  CONCURRENCY_CONFLICT: HttpStatus.CONFLICT,
};

@Catch(OutboundError)
export class OutboundExceptionFilter implements ExceptionFilter {
  catch(exception: OutboundError, host: ArgumentsHost): void {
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
