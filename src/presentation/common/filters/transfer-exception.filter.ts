import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { TransferError } from '../../../domain/transfer/transfer.errors';

const STATUS_BY_CODE: Record<string, number> = {
  TRANSFER_INVALID_INPUT: HttpStatus.BAD_REQUEST,
  TRANSFER_NOT_FOUND: HttpStatus.NOT_FOUND,
  WAREHOUSE_INACTIVE: HttpStatus.CONFLICT,
  PRODUCT_INACTIVE: HttpStatus.CONFLICT,
  LOCATION_INACTIVE: HttpStatus.CONFLICT,
  TRANSFER_INVALID_TRANSITION: HttpStatus.CONFLICT,
  TRANSFER_INSUFFICIENT_STOCK: HttpStatus.CONFLICT,
  CONCURRENCY_CONFLICT: HttpStatus.CONFLICT,
};

@Catch(TransferError)
export class TransferExceptionFilter implements ExceptionFilter {
  catch(exception: TransferError, host: ArgumentsHost): void {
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
