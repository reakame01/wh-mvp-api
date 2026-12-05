import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import {
  AuditActionEntityMismatchError,
  AuditError,
  AuditInvalidFilterError,
  AuditLogNotFoundError,
  AuditSecretKeyRejectedError,
} from '../../../domain/audit/audit.errors';
import { AuditExceptionFilter } from './audit-exception.filter';

describe('AuditExceptionFilter', () => {
  const filter = new AuditExceptionFilter();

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

  it('maps audit failures to status and a code/message body', () => {
    const cases = [
      [new AuditLogNotFoundError(), HttpStatus.NOT_FOUND],
      [
        new AuditInvalidFilterError('from must be earlier than to'),
        HttpStatus.BAD_REQUEST,
      ],
      [
        new AuditSecretKeyRejectedError(['password']),
        HttpStatus.INTERNAL_SERVER_ERROR,
      ],
      [
        new AuditError('AUDIT_LOG_IMMUTABLE', 'append-only'),
        HttpStatus.INTERNAL_SERVER_ERROR,
      ],
      [
        new AuditError('AUDIT_UNKNOWN', 'unexpected'),
        HttpStatus.INTERNAL_SERVER_ERROR,
      ],
    ] as const;

    for (const [error, httpStatus] of cases) {
      const { host, status, json } = hostWithResponse();
      filter.catch(error, host);
      expect(status).toHaveBeenCalledWith(httpStatus);
      expect(json).toHaveBeenCalledWith({
        code: error.code,
        message: error.message,
      });
    }
  });

  it('maps an action/entity mismatch to 500', () => {
    const error = new AuditActionEntityMismatchError('STOCK_ADJUSTED', 'AUTH');
    const { host, status, json } = hostWithResponse();
    filter.catch(error, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith({
      code: 'AUDIT_ACTION_ENTITY_MISMATCH',
      message: error.message,
    });
  });
});
