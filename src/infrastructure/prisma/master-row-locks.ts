import { Prisma } from '@prisma/client';

export type LockedMasterRow = {
  id: string;
  isActive: boolean;
};

/**
 * Shared locks taken in id order. The returned `isActive` is the row version
 * the lock waited for, so callers must decide from this result.
 */
export async function lockProductsForShare(
  tx: Prisma.TransactionClient,
  ids: string[],
): Promise<LockedMasterRow[]> {
  return lockMasterRows(tx, 'products', ids);
}

export async function lockLocationsForShare(
  tx: Prisma.TransactionClient,
  ids: string[],
): Promise<LockedMasterRow[]> {
  return lockMasterRows(tx, 'locations', ids);
}

async function lockMasterRows(
  tx: Prisma.TransactionClient,
  table: 'products' | 'locations',
  ids: string[],
): Promise<LockedMasterRow[]> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) {
    return [];
  }
  const rows =
    table === 'products'
      ? await tx.$queryRaw<Array<{ id: string; is_active: boolean }>>`
          SELECT id, is_active FROM products
          WHERE id IN (${Prisma.join(uniqueIds)})
          ORDER BY id
          FOR SHARE
        `
      : await tx.$queryRaw<Array<{ id: string; is_active: boolean }>>`
          SELECT id, is_active FROM locations
          WHERE id IN (${Prisma.join(uniqueIds)})
          ORDER BY id
          FOR SHARE
        `;
  return rows.map((row) => ({ id: row.id, isActive: row.is_active }));
}
