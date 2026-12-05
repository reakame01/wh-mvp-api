export type BalanceSnapshot = {
  productId: string;
  locationId: string;
  onHand: string;
  reserved: string;
};

export type BalanceEffect = {
  productId: string;
  locationId: string;
  before: { onHand: string; reserved: string };
  after: { onHand: string; reserved: string };
};

export type StockEffects = {
  balances: BalanceEffect[];
  movementIds: string[];
};

const ZERO_QUANTITIES = { onHand: '0.0000', reserved: '0.0000' };

function pairKey(productId: string, locationId: string): string {
  return `${productId}\0${locationId}`;
}

function compareBins(
  left: { productId: string; locationId: string },
  right: { productId: string; locationId: string },
): number {
  if (left.productId === right.productId) {
    if (left.locationId === right.locationId) {
      return 0;
    }
    return left.locationId < right.locationId ? -1 : 1;
  }
  return left.productId < right.productId ? -1 : 1;
}

/**
 * One effect per bin. A bin that only appears after the write (a row inserted
 * as zero in this transaction) is recorded as starting from zero.
 */
export function buildStockEffects(
  before: readonly BalanceSnapshot[],
  after: readonly BalanceSnapshot[],
  movementIds: readonly string[],
): StockEffects {
  const beforeByKey = new Map(
    before.map((row) => [pairKey(row.productId, row.locationId), row]),
  );
  const afterByKey = new Map(
    after.map((row) => [pairKey(row.productId, row.locationId), row]),
  );
  const bins = [...beforeByKey.values(), ...afterByKey.values()]
    .map((row) => ({ productId: row.productId, locationId: row.locationId }))
    .filter(
      (row, index, rows) =>
        rows.findIndex(
          (other) =>
            other.productId === row.productId &&
            other.locationId === row.locationId,
        ) === index,
    )
    .sort(compareBins);

  return {
    balances: bins.map((bin) => {
      const earlier = beforeByKey.get(pairKey(bin.productId, bin.locationId));
      const later = afterByKey.get(pairKey(bin.productId, bin.locationId));
      return {
        productId: bin.productId,
        locationId: bin.locationId,
        before: earlier
          ? { onHand: earlier.onHand, reserved: earlier.reserved }
          : ZERO_QUANTITIES,
        after: later
          ? { onHand: later.onHand, reserved: later.reserved }
          : ZERO_QUANTITIES,
      };
    }),
    movementIds: [...movementIds],
  };
}
