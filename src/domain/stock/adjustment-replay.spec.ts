import { matchesStoredAdjustment } from './adjustment-replay';
import type { StockMovement } from './stock-movement';

const at = new Date('2026-12-07T12:00:00.000Z');

function deltaMovement(overrides: Partial<StockMovement> = {}): StockMovement {
  return {
    id: 'm1',
    productId: 'p1',
    locationId: 'l1',
    type: 'ADJUSTMENT',
    quantityDelta: '5.0000',
    reasonCode: 'MISCOUNT',
    note: 'aisle',
    countedQuantity: null,
    reversesMovementId: null,
    reversedByMovementId: null,
    createdByUserId: 'u1',
    idempotencyKey: 'key-1',
    createdAt: at,
    ...overrides,
  };
}

function countMovement(overrides: Partial<StockMovement> = {}): StockMovement {
  return deltaMovement({
    quantityDelta: '-3.0000',
    countedQuantity: '7.0000',
    ...overrides,
  });
}

describe('matchesStoredAdjustment', () => {
  it('matches a delta request when scaled quantities agree', () => {
    expect(
      matchesStoredAdjustment(deltaMovement(), {
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '5',
        countedQuantity: null,
        reasonCode: 'MISCOUNT',
        note: 'aisle',
      }),
    ).toBe(true);
  });

  it('matches a count request even when on-hand has moved since', () => {
    expect(
      matchesStoredAdjustment(countMovement(), {
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: null,
        countedQuantity: '7',
        reasonCode: 'MISCOUNT',
        note: 'aisle',
      }),
    ).toBe(true);
  });

  it.each([
    ['productId', { productId: 'p2' }],
    ['locationId', { locationId: 'l2' }],
    ['quantityDelta', { quantityDelta: '6' }],
    ['reasonCode', { reasonCode: 'FOUND' as const }],
    ['note', { note: 'other' }],
  ])('rejects a delta replay that changes %s', (_field, patch) => {
    expect(
      matchesStoredAdjustment(deltaMovement(), {
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '5',
        countedQuantity: null,
        reasonCode: 'MISCOUNT',
        note: 'aisle',
        ...patch,
      }),
    ).toBe(false);
  });

  it('rejects a cross-mode replay', () => {
    expect(
      matchesStoredAdjustment(deltaMovement(), {
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: null,
        countedQuantity: '5.0000',
        reasonCode: 'MISCOUNT',
        note: 'aisle',
      }),
    ).toBe(false);

    expect(
      matchesStoredAdjustment(countMovement(), {
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '-3.0000',
        countedQuantity: null,
        reasonCode: 'MISCOUNT',
        note: 'aisle',
      }),
    ).toBe(false);
  });

  it('rejects a stored row that is not a plain adjustment', () => {
    expect(
      matchesStoredAdjustment(deltaMovement({ type: 'RECEIPT' }), {
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '5',
        countedQuantity: null,
        reasonCode: 'MISCOUNT',
        note: 'aisle',
      }),
    ).toBe(false);

    expect(
      matchesStoredAdjustment(deltaMovement({ reversesMovementId: 'other' }), {
        productId: 'p1',
        locationId: 'l1',
        quantityDelta: '5',
        countedQuantity: null,
        reasonCode: 'MISCOUNT',
        note: 'aisle',
      }),
    ).toBe(false);
  });
});
