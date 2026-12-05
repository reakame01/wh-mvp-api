import { Prisma } from '@prisma/client';
import type { BalanceSnapshot } from '../../application/audit/stock-effects';

type BalancePair = { productId: string; locationId: string };

/**
 * Reads on-hand and reserved for bins the caller already holds FOR UPDATE.
 * A pair with no row is omitted; the snapshot builder treats that as zero.
 */
export async function readBalances(
  tx: Prisma.TransactionClient,
  pairs: readonly BalancePair[],
): Promise<BalanceSnapshot[]> {
  const unique = [
    ...new Map(
      pairs.map((pair) => [`${pair.productId}\0${pair.locationId}`, pair]),
    ).values(),
  ].sort((left, right) => {
    if (left.productId === right.productId) {
      return left.locationId < right.locationId ? -1 : 1;
    }
    return left.productId < right.productId ? -1 : 1;
  });
  if (unique.length === 0) {
    return [];
  }

  const tuples = Prisma.join(
    unique.map((pair) => Prisma.sql`(${pair.productId}, ${pair.locationId})`),
  );
  const rows = await tx.$queryRaw<
    Array<{
      product_id: string;
      location_id: string;
      on_hand: Prisma.Decimal;
      reserved: Prisma.Decimal;
    }>
  >`
    SELECT product_id, location_id, on_hand, reserved
    FROM stock_balances
    WHERE (product_id, location_id) IN (${tuples})
    ORDER BY product_id, location_id
  `;
  return rows.map((row) => ({
    productId: row.product_id,
    locationId: row.location_id,
    onHand: row.on_hand.toFixed(4),
    reserved: row.reserved.toFixed(4),
  }));
}
