import type { AuditActor } from '../../audit/audit-entry';
import type { LoginFailureReason } from '../../../domain/auth/login-failure-reason';

export const LOGIN_AUDIT = Symbol('LOGIN_AUDIT');

export type RecordLoginFailedInput = {
  actor: AuditActor | null;
  email: string;
  reason: LoginFailureReason;
};

export interface LoginAuditPort {
  recordLoginFailed(input: RecordLoginFailedInput): Promise<void>;
}
