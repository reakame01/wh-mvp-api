import { parseDecimalStringToScaled } from './quantity';
import type { StockMovement } from './stock-movement';

export type NormalizedAdjustmentRequest = {
  productId: string;
  locationId: string;
  /** Present in delta mode; null in count mode. */
  quantityDelta: string | null;
  /** Present in count mode; null in delta mode. */
  countedQuantity: string | null;
  reasonCode: string;
  note: string | null;
};

/**
 * Compare a stored movement with a normalized adjustment request (A-06).
 * Used on both the idempotency lookup path and the P2002 winner path.
 */
export function matchesStoredAdjustment(
  stored: StockMovement,
  request: NormalizedAdjustmentRequest,
): boolean {
  if (stored.type !== 'ADJUSTMENT') {
    return false;
  }
  if (stored.reversesMovementId != null) {
    return false;
  }
  if (stored.productId !== request.productId) {
    return false;
  }
  if (stored.locationId !== request.locationId) {
    return false;
  }
  if (stored.reasonCode !== request.reasonCode) {
    return false;
  }
  if (stored.note !== request.note) {
    return false;
  }

  const storedCount = stored.countedQuantity ?? null;
  if (!sameOptionalDecimal(storedCount, request.countedQuantity)) {
    return false;
  }

  // Count mode: quantityDelta on the request is null; the stored delta is the
  // computed variance and must not be compared to the request.
  if (request.countedQuantity !== null) {
    return true;
  }

  if (request.quantityDelta === null) {
    return false;
  }
  return sameOptionalDecimal(stored.quantityDelta, request.quantityDelta);
}

function sameOptionalDecimal(
  left: string | null,
  right: string | null,
): boolean {
  if (left === null && right === null) {
    return true;
  }
  if (left === null || right === null) {
    return false;
  }
  return parseDecimalStringToScaled(left) === parseDecimalStringToScaled(right);
}
