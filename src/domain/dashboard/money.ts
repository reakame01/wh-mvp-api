export class InvalidDashboardMoneyError extends Error {
  constructor() {
    super('value must be a non-negative decimal string');
  }
}

const NON_NEGATIVE_DECIMAL = /^\d+(\.\d+)?$/;
const CENT_SCALE = 2;

/**
 * Half-up to two decimal places. Exact integer arithmetic, so a value such as
 * 59.9999 becomes 60.00 and 0.005 becomes 0.01.
 */
export function roundToCents(raw: string): string {
  const value = raw.trim();
  if (!NON_NEGATIVE_DECIMAL.test(value)) {
    throw new InvalidDashboardMoneyError();
  }
  const [whole, fraction = ''] = value.split('.');
  const head = fraction.slice(0, CENT_SCALE).padEnd(CENT_SCALE, '0');
  let cents = BigInt(whole) * 100n + BigInt(head);
  const remainder = fraction.slice(CENT_SCALE);
  if (remainder.length > 0 && remainder[0] >= '5') {
    cents += 1n;
  }
  const roundedWhole = cents / 100n;
  const roundedFraction = (cents % 100n).toString().padStart(CENT_SCALE, '0');
  return `${roundedWhole.toString()}.${roundedFraction}`;
}
