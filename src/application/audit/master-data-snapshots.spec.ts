import { Prisma } from '@prisma/client';
import { findSecretKeys } from '../../domain/audit/audit-secret-keys';
import { LOGIN_FAILURE_REASONS } from '../../domain/auth/login-failure-reason';
import {
  masterDataCreatedSnapshot,
  masterDataPatchSnapshot,
  userCreatedSnapshot,
} from './master-data-snapshots';

describe('master data audit snapshots', () => {
  it('names the three login failure reasons', () => {
    expect(LOGIN_FAILURE_REASONS).toEqual([
      'UNKNOWN_EMAIL',
      'USER_INACTIVE',
      'INVALID_CREDENTIALS',
    ]);
  });

  it('snapshots every business field of a created category', () => {
    const snapshot = masterDataCreatedSnapshot('CATEGORY', {
      id: 'c1',
      code: 'ELEC',
      name: 'Electronics',
      description: null,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });

    expect(snapshot).toEqual({
      before: null,
      after: {
        code: 'ELEC',
        name: 'Electronics',
        description: null,
        isActive: true,
      },
    });
  });

  it('snapshots supplier and customer contact fields on create', () => {
    const row = {
      code: 'ACME',
      name: 'Acme',
      email: 'a@acme.test',
      phone: null,
      address: 'Bangkok',
      isActive: true,
      password: 'nope',
    };

    expect(masterDataCreatedSnapshot('SUPPLIER', row).after).toEqual({
      code: 'ACME',
      name: 'Acme',
      email: 'a@acme.test',
      phone: null,
      address: 'Bangkok',
      isActive: true,
    });
    expect(masterDataCreatedSnapshot('CUSTOMER', row).after).toEqual(
      masterDataCreatedSnapshot('SUPPLIER', row).after,
    );
  });

  it('snapshots a created warehouse and location', () => {
    expect(
      masterDataCreatedSnapshot('WAREHOUSE', {
        code: 'BKK',
        name: 'Bangkok',
        address: null,
        isActive: true,
      }).after,
    ).toEqual({
      code: 'BKK',
      name: 'Bangkok',
      address: null,
      isActive: true,
    });
    expect(
      masterDataCreatedSnapshot('LOCATION', {
        warehouseId: 'w1',
        code: 'A-01',
        name: 'Aisle',
        parentLocationId: null,
        isActive: true,
      }).after,
    ).toEqual({
      warehouseId: 'w1',
      code: 'A-01',
      name: 'Aisle',
      parentLocationId: null,
      isActive: true,
    });
  });

  it('stores a created product reorder point at four decimal places', () => {
    const snapshot = masterDataCreatedSnapshot('PRODUCT', {
      sku: 'SKU-1',
      barcode: null,
      name: 'Bolt',
      categoryId: 'c1',
      unit: 'EA',
      reorderPoint: new Prisma.Decimal('10'),
      imageUrl: null,
      isActive: true,
      standardCost: '9.0000',
    });

    expect(snapshot.after).toEqual({
      sku: 'SKU-1',
      barcode: null,
      name: 'Bolt',
      categoryId: 'c1',
      unit: 'EA',
      reorderPoint: '10.0000',
      standardCost: '9.0000',
      imageUrl: null,
      isActive: true,
    });
  });

  it('keeps only the fields a category patch sent', () => {
    const before = { name: 'Old', description: 'Keep', isActive: true };
    const after = { name: 'New', description: 'Keep', isActive: true };

    expect(
      masterDataPatchSnapshot('CATEGORY', before, after, { name: 'New' }),
    ).toEqual({
      before: { name: 'Old' },
      after: { name: 'New' },
    });
  });

  it('records a null sent field and an unchanged value', () => {
    const before = { description: 'Old', name: 'Same' };
    const after = { description: null, name: 'Same' };

    expect(
      masterDataPatchSnapshot('CATEGORY', before, after, {
        description: null,
        name: 'Same',
      }),
    ).toEqual({
      before: { description: 'Old', name: 'Same' },
      after: { description: null, name: 'Same' },
    });
  });

  it('records an empty patch as empty objects', () => {
    expect(
      masterDataPatchSnapshot(
        'SUPPLIER',
        { name: 'Acme', email: 'a@acme.test' },
        { name: 'Acme', email: 'a@acme.test' },
        { name: undefined, email: undefined },
      ),
    ).toEqual({ before: {}, after: {} });
  });

  it('records a standard cost patch and leaves it out when it was not sent', () => {
    expect(
      masterDataPatchSnapshot(
        'PRODUCT',
        { standardCost: new Prisma.Decimal('1'), name: 'Bolt' },
        { standardCost: '2.5', name: 'Bolt' },
        { standardCost: '2.5' },
      ),
    ).toEqual({
      before: { standardCost: '1.0000' },
      after: { standardCost: '2.5000' },
    });

    expect(
      masterDataPatchSnapshot(
        'PRODUCT',
        { standardCost: '1.0000', name: 'Bolt' },
        { standardCost: '1.0000', name: 'Renamed' },
        { name: 'Renamed' },
      ),
    ).toEqual({
      before: { name: 'Bolt' },
      after: { name: 'Renamed' },
    });
  });

  it('formats a product reorder point on both sides of a patch', () => {
    expect(
      masterDataPatchSnapshot(
        'PRODUCT',
        { reorderPoint: new Prisma.Decimal('10'), imageUrl: 'https://img' },
        { reorderPoint: '5', imageUrl: null },
        { reorderPoint: '5', imageUrl: null },
      ),
    ).toEqual({
      before: { reorderPoint: '10.0000', imageUrl: 'https://img' },
      after: { reorderPoint: '5.0000', imageUrl: null },
    });
  });

  it('snapshots a created user without the name or password', () => {
    const snapshot = userCreatedSnapshot({
      email: 'staff@example.com',
      role: 'Staff',
      isActive: true,
    });

    expect(snapshot).toEqual({
      before: null,
      after: { email: 'staff@example.com', role: 'Staff', isActive: true },
    });
    expect(findSecretKeys(snapshot.after)).toEqual([]);
  });

  it('does not put a forbidden key in any master data snapshot', () => {
    const created = masterDataCreatedSnapshot('CUSTOMER', {
      code: 'C',
      name: 'C',
      email: 'c@example.com',
      phone: null,
      address: null,
      isActive: true,
      passwordHash: 'secret',
    });
    const patched = masterDataPatchSnapshot(
      'CUSTOMER',
      { email: 'old@example.com' },
      { email: 'new@example.com' },
      { email: 'new@example.com', password: 'nope' },
    );

    expect(findSecretKeys(created.after)).toEqual([]);
    expect(findSecretKeys(patched.before)).toEqual([]);
    expect(findSecretKeys(patched.after)).toEqual([]);
    expect(patched.after).not.toHaveProperty('password');
  });
});
