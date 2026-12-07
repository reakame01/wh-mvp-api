import { normalizeAdjustmentReason } from './adjustment-reason';
import { InvalidStockInputError } from './stock.errors';

describe('normalizeAdjustmentReason', () => {
  it('accepts known codes and trims note', () => {
    expect(normalizeAdjustmentReason('miscount', '  aisle B  ')).toEqual({
      reasonCode: 'MISCOUNT',
      note: 'aisle B',
    });
  });

  it('allows null note for non-OTHER codes', () => {
    expect(normalizeAdjustmentReason('DAMAGED', '  ')).toEqual({
      reasonCode: 'DAMAGED',
      note: null,
    });
  });

  it('requires note when reasonCode is OTHER', () => {
    expect(() => normalizeAdjustmentReason('OTHER', null)).toThrow(
      InvalidStockInputError,
    );
    expect(() => normalizeAdjustmentReason('OTHER', '  ')).toThrow(
      InvalidStockInputError,
    );
    expect(normalizeAdjustmentReason('OTHER', 'manual fix')).toEqual({
      reasonCode: 'OTHER',
      note: 'manual fix',
    });
  });

  it('rejects unknown reasonCode', () => {
    expect(() => normalizeAdjustmentReason('BROKEN')).toThrow(
      InvalidStockInputError,
    );
  });

  it('accepts a note of 500 characters and rejects 501', () => {
    const note500 = 'x'.repeat(500);
    expect(normalizeAdjustmentReason('OTHER', note500)).toEqual({
      reasonCode: 'OTHER',
      note: note500,
    });
    expect(() => normalizeAdjustmentReason('DAMAGED', 'y'.repeat(501))).toThrow(
      InvalidStockInputError,
    );
  });
});
