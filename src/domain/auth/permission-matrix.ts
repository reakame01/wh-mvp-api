import { Role } from './role';
import { PERMISSION_CODES, type PermissionCode } from './permission';

/**
 * Seed matrix for Stage 2 (ADR 0002), extended for outbound fulfilment (ADR 0005)
 * and transfer fulfilment (ADR 0006).
 * users:* → Admin only; audit:read → Manager + Admin;
 * *:read → all roles;
 * outbound:fulfil and transfer:fulfil → Staff + Manager + Admin;
 * other codes → Manager + Admin.
 */
export function rolesForPermission(code: PermissionCode): Role[] {
  if (code.startsWith('users:')) {
    return [Role.Admin];
  }
  if (code === 'audit:read') {
    return [Role.Manager, Role.Admin];
  }
  if (code === 'outbound:fulfil' || code === 'transfer:fulfil') {
    return [Role.Staff, Role.Manager, Role.Admin];
  }
  if (code.endsWith(':read')) {
    return [Role.Viewer, Role.Staff, Role.Manager, Role.Admin];
  }
  return [Role.Manager, Role.Admin];
}

export function buildRolePermissionPairs(): Array<{
  role: Role;
  code: PermissionCode;
}> {
  const pairs: Array<{ role: Role; code: PermissionCode }> = [];
  for (const code of PERMISSION_CODES) {
    for (const role of rolesForPermission(code)) {
      pairs.push({ role, code });
    }
  }
  return pairs;
}
