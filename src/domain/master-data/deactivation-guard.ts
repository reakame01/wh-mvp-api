import { parseDecimalStringToScaled } from '../stock/quantity';
import {
  LocationHasStockError,
  ProductHasOpenPurchaseOrdersError,
  ProductHasStockError,
  type StockHoldDetails,
} from './master-data.errors';

/** How many purchase order ids a conflict response lists. */
export const OPEN_PURCHASE_ORDER_ID_LIMIT = 10;

export type OpenPurchaseOrderRef = {
  id: string;
  number: string;
};

/**
 * Stock wins over open purchase orders. Ids are ordered by purchase order
 * number so the response does not depend on the query's row order.
 */
export function productDeactivationBlock(
  hold: StockHoldDetails,
  openPurchaseOrders: OpenPurchaseOrderRef[],
): ProductHasStockError | ProductHasOpenPurchaseOrdersError | null {
  if (holdIsPositive(hold)) {
    return new ProductHasStockError(hold);
  }
  if (openPurchaseOrders.length === 0) {
    return null;
  }
  const ordered = [...openPurchaseOrders].sort((left, right) =>
    left.number.localeCompare(right.number),
  );
  return new ProductHasOpenPurchaseOrdersError({
    count: ordered.length,
    purchaseOrderIds: ordered
      .slice(0, OPEN_PURCHASE_ORDER_ID_LIMIT)
      .map((order) => order.id),
  });
}

export function locationDeactivationBlock(
  hold: StockHoldDetails,
): LocationHasStockError | null {
  return holdIsPositive(hold) ? new LocationHasStockError(hold) : null;
}

function holdIsPositive(hold: StockHoldDetails): boolean {
  return (
    parseDecimalStringToScaled(hold.onHand) > 0n ||
    parseDecimalStringToScaled(hold.reserved) > 0n ||
    parseDecimalStringToScaled(hold.inTransit) > 0n
  );
}
