import { Role } from '../../domain/auth/role';
import { toAuditActor } from './to-audit-actor';

describe('toAuditActor', () => {
  it('copies the user id and role from the request user', () => {
    expect(
      toAuditActor({
        userId: 'user-1',
        email: 'staff@warehouse.local',
        role: Role.Staff,
      }),
    ).toEqual({ userId: 'user-1', role: Role.Staff });
  });
});
