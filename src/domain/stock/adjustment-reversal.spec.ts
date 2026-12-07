import {
  assertReversible,
  normalizeReversalNote,
  reversalDelta,
} from './adjustment-reversal';
import { ADJUSTMENT_NOTE_MAX } from './adjustment-reason';
import {
  InvalidStockInputError,
  StockAdjustmentNotReversibleError,
} from './stock.errors';
import type { StockMovementType } from './stock-movement';

describe('normalizeReversalNote', () => {
  it('trims a note and keeps one of exactly 500 characters', () => {
    const body = 'a'.repeat(ADJUSTMENT_NOTE_MAX);
    expect(normalizeReversalNote(`  ${body}  `)).toBe(body);
  });

  it.each([undefined, null, '', '   ', 'a'.repeat(ADJUSTMENT_NOTE_MAX + 1)])(
    'rejects %p',
    (raw) => {
      expect(() => normalizeReversalNote(raw)).toThrow(InvalidStockInputError);
    },
  );
});

describe('assertReversible', () => {
  it('accepts a plain adjustment', () => {
    expect(() =>
      assertReversible({ type: 'ADJUSTMENT', reversesMovementId: null }),
    ).not.toThrow();
  });

  it('accepts an adjustment that has no reversal link yet', () => {
    expect(() => assertReversible({ type: 'ADJUSTMENT' })).not.toThrow();
  });

  it.each([
    'RECEIPT',
    'ISSUE',
    'TRANSFER_OUT',
    'TRANSFER_IN',
  ] as const satisfies readonly StockMovementType[])(
    'rejects a %s movement',
    (type) => {
      expect(() =>
        assertReversible({ type, reversesMovementId: null }),
      ).toThrow(StockAdjustmentNotReversibleError);
    },
  );

  it('rejects reversing a reversal', () => {
    expect(() =>
      assertReversible({
        type: 'ADJUSTMENT',
        reversesMovementId: 'cmoriginal',
      }),
    ).toThrow(StockAdjustmentNotReversibleError);
  });
});

describe('reversalDelta', () => {
  it('negates a positive delta', () => {
    expect(reversalDelta('5.0000')).toBe('-5.0000');
  });

  it('negates a negative delta', () => {
    expect(reversalDelta('-2')).toBe('2.0000');
  });
});
