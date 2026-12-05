import { InvalidDashboardMoneyError, roundToCents } from './money';

describe('roundToCents', () => {
  it('rounds a non-negative decimal half-up to two places', () => {
    expect(roundToCents('0')).toBe('0.00');
    expect(roundToCents('0.005')).toBe('0.01');
    expect(roundToCents('0.00499999')).toBe('0.00');
    expect(roundToCents('59.9999')).toBe('60.00');
    expect(roundToCents('123456789012345678901234567890.125')).toBe(
      '123456789012345678901234567890.13',
    );
  });

  it('rounds the digit just below and just at five', () => {
    expect(roundToCents('10.004')).toBe('10.00');
    expect(roundToCents('10.005')).toBe('10.01');
  });

  it('rejects a value that is not a non-negative decimal string', () => {
    expect(() => roundToCents('abc')).toThrow(InvalidDashboardMoneyError);
    expect(() => roundToCents('-1')).toThrow(InvalidDashboardMoneyError);
    expect(() => roundToCents('')).toThrow(InvalidDashboardMoneyError);
    expect(() => roundToCents('1.')).toThrow(InvalidDashboardMoneyError);
  });
});
