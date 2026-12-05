import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { AuditError } from '../../../domain/audit/audit.errors';

const STATUS_BY_CODE: Record<string, number> = {
  AUDIT_LOG_NOT_FOUND: HttpStatus.NOT_FOUND,
  AUDIT_INVALID_FILTER: HttpStatus.BAD_REQUEST,
  AUDIT_ACTION_ENTITY_MISMATCH: HttpStatus.INTERNAL_SERVER_ERROR,
  AUDIT_SECRET_KEY_REJECTED: HttpStatus.INTERNAL_SERVER_ERROR,
  AUDIT_LOG_IMMUTABLE: HttpStatus.INTERNAL_SERVER_ERROR,
};

@Catch(AuditError)
export class AuditExceptionFilter implements ExceptionFilter {
  catch(exception: AuditError, host: ArgumentsHost): void {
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
