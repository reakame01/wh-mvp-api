import { InvalidStockInputError } from './stock.errors';

export const IDEMPOTENCY_KEY_MAX = 128;

/** Prefix of the key derived for POST /stock/adjustments/:id/reversal. */
export const REVERSAL_IDEMPOTENCY_KEY_PREFIX = 'reversal:';

export function reversalIdempotencyKey(movementId: string): string {
  return `${REVERSAL_IDEMPOTENCY_KEY_PREFIX}${movementId}`;
}

/** Prefixes the server derives for GRN, ship, transfer, and reversal keys. */
export const RESERVED_IDEMPOTENCY_KEY_PREFIXES = [
  'grn:',
  'ship:',
  'transfer-out:',
  'transfer-in:',
  REVERSAL_IDEMPOTENCY_KEY_PREFIX,
] as const;

/**
 * Trim and validate a client Idempotency-Key for adjustments.
 * Rejects blank, overlong, and reserved server-derived prefixes.
 */
export function assertClientIdempotencyKey(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new InvalidStockInputError('Idempotency-Key must not be blank');
  }
  if (trimmed.length > IDEMPOTENCY_KEY_MAX) {
    throw new InvalidStockInputError(
      `Idempotency-Key must be at most ${IDEMPOTENCY_KEY_MAX} characters`,
    );
  }
  for (const prefix of RESERVED_IDEMPOTENCY_KEY_PREFIXES) {
    if (trimmed.startsWith(prefix)) {
      throw new InvalidStockInputError(
        `Idempotency-Key must not start with a reserved prefix (${prefix})`,
      );
    }
  }
  return trimmed;
}
