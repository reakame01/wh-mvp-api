import { ADJUSTMENT_NOTE_MAX } from './adjustment-reason';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from './quantity';
import {
  InvalidStockInputError,
  StockAdjustmentNotReversibleError,
} from './stock.errors';
import type { StockMovementType } from './stock-movement';

/** Trim a required reversal note to 1–500 characters. */
export function normalizeReversalNote(raw: string | null | undefined): string {
  const note = typeof raw === 'string' ? raw.trim() : '';
  if (note.length < 1 || note.length > ADJUSTMENT_NOTE_MAX) {
    throw new InvalidStockInputError(
      `note is required and must be at most ${ADJUSTMENT_NOTE_MAX} characters`,
    );
  }
  return note;
}

/** A plain adjustment is the only reversible movement. */
export function assertReversible(movement: {
  type: StockMovementType;
  reversesMovementId?: string | null;
}): void {
  if (movement.type !== 'ADJUSTMENT' || movement.reversesMovementId != null) {
    throw new StockAdjustmentNotReversibleError();
  }
}

/** Exact opposite of the original delta, at the ledger scale. */
export function reversalDelta(quantityDelta: string): string {
  return formatScaledToDecimalString(
    -parseDecimalStringToScaled(quantityDelta),
  );
}
