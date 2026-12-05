import { Prisma } from '@prisma/client';
import type { AuditEntityType } from '../../domain/audit/audit-action';
import type { AuditSnapshot } from './document-snapshots';

type MasterDataEntityType = Extract<
  AuditEntityType,
  'CATEGORY' | 'SUPPLIER' | 'CUSTOMER' | 'WAREHOUSE' | 'LOCATION' | 'PRODUCT'
>;

const CREATED_FIELDS: Record<MasterDataEntityType, readonly string[]> = {
  CATEGORY: ['code', 'name', 'description', 'isActive'],
  SUPPLIER: ['code', 'name', 'email', 'phone', 'address', 'isActive'],
  CUSTOMER: ['code', 'name', 'email', 'phone', 'address', 'isActive'],
  WAREHOUSE: ['code', 'name', 'address', 'isActive'],
  LOCATION: ['warehouseId', 'code', 'name', 'parentLocationId', 'isActive'],
  PRODUCT: [
    'sku',
    'barcode',
    'name',
    'categoryId',
    'unit',
    'reorderPoint',
    'standardCost',
    'imageUrl',
    'isActive',
  ],
};

const PATCH_FIELDS: Record<MasterDataEntityType, readonly string[]> = {
  CATEGORY: ['name', 'description', 'isActive'],
  SUPPLIER: ['name', 'email', 'phone', 'address', 'isActive'],
  CUSTOMER: ['name', 'email', 'phone', 'address', 'isActive'],
  WAREHOUSE: ['name', 'address', 'isActive'],
  LOCATION: ['name', 'parentLocationId', 'isActive'],
  PRODUCT: [
    'barcode',
    'name',
    'categoryId',
    'unit',
    'reorderPoint',
    'standardCost',
    'imageUrl',
    'isActive',
  ],
};

function formatField(key: string, value: unknown): unknown {
  if (
    (key !== 'reorderPoint' && key !== 'standardCost') ||
    value === null ||
    value === undefined
  ) {
    return value ?? null;
  }
  return new Prisma.Decimal(value as Prisma.Decimal.Value).toFixed(4);
}

function pick(fields: readonly string[], row: object): Record<string, unknown> {
  const source = row as Record<string, unknown>;
  const snapshot: Record<string, unknown> = {};
  for (const key of fields) {
    snapshot[key] = formatField(key, source[key]);
  }
  return snapshot;
}

export function masterDataCreatedSnapshot(
  entityType: MasterDataEntityType,
  row: object,
): AuditSnapshot {
  return {
    before: null,
    after: pick(CREATED_FIELDS[entityType], row),
  };
}

export function masterDataPatchSnapshot(
  entityType: MasterDataEntityType,
  beforeRow: object,
  afterRow: object,
  sent: object,
): AuditSnapshot {
  const allowed = PATCH_FIELDS[entityType];
  const provided = sent as Record<string, unknown>;
  const keys = allowed.filter(
    (key) =>
      Object.prototype.hasOwnProperty.call(provided, key) &&
      provided[key] !== undefined,
  );
  const beforeSource = beforeRow as Record<string, unknown>;
  const afterSource = afterRow as Record<string, unknown>;
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const key of keys) {
    before[key] = formatField(key, beforeSource[key]);
    after[key] = formatField(key, afterSource[key]);
  }
  return { before, after };
}

export function definedAuditFields(input: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );
}

export function userCreatedSnapshot(user: {
  email: string;
  role: string;
  isActive: boolean;
}): AuditSnapshot {
  return {
    before: null,
    after: {
      email: user.email,
      role: user.role,
      isActive: user.isActive,
    },
  };
}
