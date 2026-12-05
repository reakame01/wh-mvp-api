import {
  AuditInvalidFilterError,
  AuditLogNotFoundError,
  AuditSecretKeyRejectedError,
} from './audit.errors';
import { findSecretKeys } from './audit-secret-keys';

describe('findSecretKeys', () => {
  it('finds a forbidden key at the top level', () => {
    expect(findSecretKeys({ email: 'a@x', passwordHash: 'h' })).toEqual([
      'passwordHash',
    ]);
  });

  it('finds a forbidden key nested inside an array, ignoring case', () => {
    expect(findSecretKeys({ a: { b: [{ Token: 'x' }] } })).toEqual(['Token']);
  });

  it('does not treat a longer key name as a secret', () => {
    expect(findSecretKeys({ tokenCount: 1, email: 'a@x' })).toEqual([]);
  });

  it('returns an empty list for null and primitives', () => {
    expect(findSecretKeys(null)).toEqual([]);
    expect(findSecretKeys('password')).toEqual([]);
    expect(findSecretKeys(1)).toEqual([]);
  });

  it('returns every forbidden key, including one nested beside an allowed key', () => {
    expect(
      findSecretKeys({
        secret: 's',
        profile: { password: 'p', name: 'n' },
      }),
    ).toEqual(['secret', 'password']);
  });
});

describe('audit errors', () => {
  it('uses the AUDIT_SECRET_KEY_REJECTED code', () => {
    const error = new AuditSecretKeyRejectedError(['passwordHash']);
    expect(error.name).toBe('AuditError');
    expect(error.code).toBe('AUDIT_SECRET_KEY_REJECTED');
    expect(error.message).toContain('passwordHash');
  });

  it('uses the not-found and invalid-filter codes', () => {
    expect(new AuditLogNotFoundError().code).toBe('AUDIT_LOG_NOT_FOUND');
    expect(new AuditInvalidFilterError().code).toBe('AUDIT_INVALID_FILTER');
  });
});
