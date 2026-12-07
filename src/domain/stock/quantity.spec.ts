import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
  requireNonNegativeDecimalString,
  requireNonZeroDecimalString,
} from './quantity';
import { availableQuantity } from './stock-balance';
import { InvalidStockInputError } from './stock.errors';

describe('quantity helpers', () => {
  it('parses and formats fixed 4dp without float drift', () => {
    expect(parseDecimalStringToScaled('10.5')).toBe(105000n);
    expect(formatScaledToDecimalString(105000n)).toBe('10.5000');
    expect(requireNonZeroDecimalString('-2')).toBe('-2.0000');
  });

  it('rejects zero delta', () => {
    expect(() => requireNonZeroDecimalString('0')).toThrow(
      InvalidStockInputError,
    );
    expect(() => requireNonZeroDecimalString('0.0000')).toThrow(
      InvalidStockInputError,
    );
  });

  it('rejects values that exceed Decimal(18,4)', () => {
    expect(() => parseDecimalStringToScaled('100000000000000')).toThrow(
      InvalidStockInputError,
    );
    expect(() =>
      parseDecimalStringToScaled('-99999999999999.9999'),
    ).not.toThrow();
    expect(() =>
      parseDecimalStringToScaled('99999999999999.9999'),
    ).not.toThrow();
  });

  it('computes available = onHand - reserved', () => {
    expect(availableQuantity('10.0000', '2.5000')).toBe('7.5000');
    expect(availableQuantity('1.0000', '0.0000')).toBe('1.0000');
  });

  it('normalizes a non-negative count including zero', () => {
    expect(requireNonNegativeDecimalString('0')).toBe('0.0000');
    expect(requireNonNegativeDecimalString('7.5')).toBe('7.5000');
  });

  it('rejects a malformed or blank count', () => {
    expect(() => requireNonNegativeDecimalString('abc')).toThrow(
      InvalidStockInputError,
    );
    expect(() => requireNonNegativeDecimalString('  ')).toThrow(
      InvalidStockInputError,
    );
  });

  it('rejects a negative or over-precise count', () => {
    expect(() => requireNonNegativeDecimalString('-0.0001')).toThrow(
      InvalidStockInputError,
    );
    expect(() => requireNonNegativeDecimalString('1.00001')).toThrow(
      InvalidStockInputError,
    );
  });
});
