import { InvalidStockInputError } from './stock.errors';

export const ADJUSTMENT_REASON_CODES = [
  'DAMAGED',
  'LOST',
  'MISCOUNT',
  'FOUND',
  'OTHER',
] as const;

/** Same limit as PO, SO, and transfer notes (Stage 8 A-11). */
export const ADJUSTMENT_NOTE_MAX = 500;

export type AdjustmentReasonCode = (typeof ADJUSTMENT_REASON_CODES)[number];

export type NormalizedAdjustmentReason = {
  reasonCode: AdjustmentReasonCode;
  note: string | null;
};

function isReasonCode(value: string): value is AdjustmentReasonCode {
  return (ADJUSTMENT_REASON_CODES as readonly string[]).includes(value);
}

/**
 * Validate reasonCode (+ note required for OTHER).
 * Empty/whitespace note becomes null for non-OTHER codes.
 */
export function normalizeAdjustmentReason(
  reasonCode: string,
  note?: string | null,
): NormalizedAdjustmentReason {
  const code = reasonCode.trim().toUpperCase();
  if (!isReasonCode(code)) {
    throw new InvalidStockInputError(
      `reasonCode must be one of: ${ADJUSTMENT_REASON_CODES.join(', ')}`,
    );
  }

  const trimmedNote =
    note === undefined || note === null ? null : note.trim() || null;

  if (trimmedNote !== null && trimmedNote.length > ADJUSTMENT_NOTE_MAX) {
    throw new InvalidStockInputError(
      `note must be at most ${ADJUSTMENT_NOTE_MAX} characters`,
    );
  }

  if (code === 'OTHER' && !trimmedNote) {
    throw new InvalidStockInputError(
      'note is required when reasonCode is OTHER',
    );
  }

  return { reasonCode: code, note: trimmedNote };
}
