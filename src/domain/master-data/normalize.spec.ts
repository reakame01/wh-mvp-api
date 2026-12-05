import { InvalidMasterDataInputError } from './master-data.errors';
import {
  normalizeOptionalParentId,
  requireNonNegativeDecimal,
  requireStandardCost,
  requireTrimmedNonEmpty,
} from './normalize';

describe('normalize helpers', () => {
  it('rejects whitespace-only code', () => {
    expect(() => requireTrimmedNonEmpty('   ', 'code')).toThrow(
      InvalidMasterDataInputError,
    );
  });

  it('maps empty parent id to null', () => {
    expect(normalizeOptionalParentId('')).toBeNull();
    expect(normalizeOptionalParentId('  ')).toBeNull();
    expect(normalizeOptionalParentId(undefined)).toBeUndefined();
    expect(normalizeOptionalParentId('abc')).toBe('abc');
  });

  it('accepts non-negative decimals as string', () => {
    expect(requireNonNegativeDecimal('0')).toBe('0');
    expect(requireNonNegativeDecimal('10.5')).toBe('10.5');
    expect(requireNonNegativeDecimal(3)).toBe('3');
  });

  it('accepts a standard cost within Decimal(18,4)', () => {
    expect(requireStandardCost('0')).toBe('0');
    expect(requireStandardCost('12.5')).toBe('12.5');
    expect(requireStandardCost(' 99999999999999.9999 ')).toBe(
      '99999999999999.9999',
    );
  });

  it('rejects a standard cost that is negative, non-numeric, or too precise', () => {
    for (const value of ['-1', 'abc', '1.23456', '100000000000000', '']) {
      expect(() => requireStandardCost(value)).toThrow(
        InvalidMasterDataInputError,
      );
    }
  });

  it('rejects negative or non-decimal reorderPoint', () => {
    expect(() => requireNonNegativeDecimal('-1')).toThrow(
      InvalidMasterDataInputError,
    );
    expect(() => requireNonNegativeDecimal('1e3')).toThrow(
      InvalidMasterDataInputError,
    );
  });
});
