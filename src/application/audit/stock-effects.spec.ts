import { buildStockEffects, type BalanceSnapshot } from './stock-effects';

function snapshot(
  productId: string,
  locationId: string,
  onHand: string,
  reserved: string,
): BalanceSnapshot {
  return { productId, locationId, onHand, reserved };
}

describe('buildStockEffects', () => {
  it('orders balances by product then location and keeps movement ids in order', () => {
    const before = [
      snapshot('p2', 'l1', '1.0000', '0.0000'),
      snapshot('p1', 'l2', '4.0000', '1.0000'),
      snapshot('p1', 'l1', '10.0000', '2.0000'),
    ];
    const after = [
      snapshot('p1', 'l2', '4.0000', '3.0000'),
      snapshot('p2', 'l1', '0.0000', '0.0000'),
      snapshot('p1', 'l1', '7.0000', '2.0000'),
    ];

    expect(buildStockEffects(before, after, ['m2', 'm1'])).toEqual({
      balances: [
        {
          productId: 'p1',
          locationId: 'l1',
          before: { onHand: '10.0000', reserved: '2.0000' },
          after: { onHand: '7.0000', reserved: '2.0000' },
        },
        {
          productId: 'p1',
          locationId: 'l2',
          before: { onHand: '4.0000', reserved: '1.0000' },
          after: { onHand: '4.0000', reserved: '3.0000' },
        },
        {
          productId: 'p2',
          locationId: 'l1',
          before: { onHand: '1.0000', reserved: '0.0000' },
          after: { onHand: '0.0000', reserved: '0.0000' },
        },
      ],
      movementIds: ['m2', 'm1'],
    });
  });

  it('keeps one entry when the same bin is listed twice', () => {
    const first = snapshot('p1', 'l1', '1.0000', '0.0000');
    const last = snapshot('p1', 'l1', '2.0000', '0.0000');

    expect(buildStockEffects([first, last], [last], [])).toEqual({
      balances: [
        {
          productId: 'p1',
          locationId: 'l1',
          before: { onHand: '2.0000', reserved: '0.0000' },
          after: { onHand: '2.0000', reserved: '0.0000' },
        },
      ],
      movementIds: [],
    });
  });

  it('treats a bin missing from the before snapshot as zero', () => {
    expect(
      buildStockEffects([], [snapshot('p1', 'l1', '5.0000', '0.0000')], ['m1']),
    ).toEqual({
      balances: [
        {
          productId: 'p1',
          locationId: 'l1',
          before: { onHand: '0.0000', reserved: '0.0000' },
          after: { onHand: '5.0000', reserved: '0.0000' },
        },
      ],
      movementIds: ['m1'],
    });
  });
});
