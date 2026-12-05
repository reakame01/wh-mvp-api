import { Role } from './role';
import {
  buildRolePermissionPairs,
  rolesForPermission,
} from './permission-matrix';

describe('permission matrix (seed rules)', () => {
  it('grants users:write only to Admin', () => {
    expect(rolesForPermission('users:write')).toEqual([Role.Admin]);
    expect(rolesForPermission('users:read')).toEqual([Role.Admin]);
  });

  it('grants products:read to all roles', () => {
    expect(rolesForPermission('products:read')).toEqual([
      Role.Viewer,
      Role.Staff,
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants products:write to Manager and Admin only', () => {
    expect(rolesForPermission('products:write')).toEqual([
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants stock:read to all roles and stock:write to Manager+Admin', () => {
    expect(rolesForPermission('stock:read')).toEqual([
      Role.Viewer,
      Role.Staff,
      Role.Manager,
      Role.Admin,
    ]);
    expect(rolesForPermission('stock:write')).toEqual([
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants inbound:read to all roles and inbound:write to Manager+Admin', () => {
    expect(rolesForPermission('inbound:read')).toEqual([
      Role.Viewer,
      Role.Staff,
      Role.Manager,
      Role.Admin,
    ]);
    expect(rolesForPermission('inbound:write')).toEqual([
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants customers:read to all roles and customers:write to Manager+Admin', () => {
    expect(rolesForPermission('customers:read')).toEqual([
      Role.Viewer,
      Role.Staff,
      Role.Manager,
      Role.Admin,
    ]);
    expect(rolesForPermission('customers:write')).toEqual([
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants outbound:read to all roles and outbound:write to Manager+Admin', () => {
    expect(rolesForPermission('outbound:read')).toEqual([
      Role.Viewer,
      Role.Staff,
      Role.Manager,
      Role.Admin,
    ]);
    expect(rolesForPermission('outbound:write')).toEqual([
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants outbound:fulfil to Staff, Manager, and Admin but not Viewer', () => {
    expect(rolesForPermission('outbound:fulfil')).toEqual([
      Role.Staff,
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants transfer:read to all roles and transfer:write to Manager+Admin', () => {
    expect(rolesForPermission('transfer:read')).toEqual([
      Role.Viewer,
      Role.Staff,
      Role.Manager,
      Role.Admin,
    ]);
    expect(rolesForPermission('transfer:write')).toEqual([
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants transfer:fulfil to Staff, Manager, and Admin but not Viewer', () => {
    expect(rolesForPermission('transfer:fulfil')).toEqual([
      Role.Staff,
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('grants audit:read to Manager and Admin only', () => {
    expect(rolesForPermission('audit:read')).toEqual([
      Role.Manager,
      Role.Admin,
    ]);
    const auditRead = buildRolePermissionPairs().filter(
      (pair) => pair.code === 'audit:read',
    );
    expect(auditRead.map((pair) => pair.role)).toEqual([
      Role.Manager,
      Role.Admin,
    ]);
  });

  it('does not give Viewer any write permission', () => {
    const viewerWrites = buildRolePermissionPairs().filter(
      (p) => p.role === Role.Viewer && p.code.endsWith(':write'),
    );
    expect(viewerWrites).toEqual([]);
  });
});
