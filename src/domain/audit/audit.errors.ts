export class AuditError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AuditError';
  }
}

export class AuditLogNotFoundError extends AuditError {
  constructor() {
    super('AUDIT_LOG_NOT_FOUND', 'Audit log not found');
  }
}

export class AuditInvalidFilterError extends AuditError {
  constructor(message = 'Invalid audit log filter') {
    super('AUDIT_INVALID_FILTER', message);
  }
}

export class AuditSecretKeyRejectedError extends AuditError {
  constructor(keys: readonly string[]) {
    super(
      'AUDIT_SECRET_KEY_REJECTED',
      `Audit snapshot contains forbidden keys: ${keys.join(', ')}`,
    );
  }
}
