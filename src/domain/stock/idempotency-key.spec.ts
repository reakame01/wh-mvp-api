import {
  RESERVED_IDEMPOTENCY_KEY_PREFIXES,
  assertClientIdempotencyKey,
  reversalIdempotencyKey,
} from './idempotency-key';
import { InvalidStockInputError } from './stock.errors';

describe('assertClientIdempotencyKey', () => {
  it('trims a normal client key', () => {
    expect(assertClientIdempotencyKey(' key-1 ')).toBe('key-1');
  });

  it.each([...RESERVED_IDEMPOTENCY_KEY_PREFIXES])(
    'rejects a key that starts with %s',
    (prefix) => {
      expect(() => assertClientIdempotencyKey(`${prefix}abc`)).toThrow(
        InvalidStockInputError,
      );
    },
  );

  it('accepts a key of exactly 128 characters and a prefix that only resembles a reserved one', () => {
    expect(assertClientIdempotencyKey('k'.repeat(128))).toHaveLength(128);
    expect(assertClientIdempotencyKey('grn-abc')).toBe('grn-abc');
    expect(assertClientIdempotencyKey('GRN:abc')).toBe('GRN:abc');
  });

  it('builds the derived reversal key from the movement id', () => {
    expect(reversalIdempotencyKey('m1')).toBe('reversal:m1');
  });

  it('rejects a blank or overlong key', () => {
    expect(() => assertClientIdempotencyKey('  ')).toThrow(
      InvalidStockInputError,
    );
    expect(() => assertClientIdempotencyKey('k'.repeat(129))).toThrow(
      InvalidStockInputError,
    );
  });
});
