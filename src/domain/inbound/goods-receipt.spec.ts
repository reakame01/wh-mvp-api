import { InboundOverReceiptError } from './inbound.errors';
import { receiveQuantity, statusAfterReceipt } from './goods-receipt';

describe('goods receipt quantities', () => {
  it('adds a partial receipt and leaves the purchase order partially received', () => {
    expect(receiveQuantity('10.0000', '0.0000', '4')).toBe('4.0000');
    expect(
      statusAfterReceipt([
        { orderedQty: '10.0000', receivedQty: '4.0000' },
        { orderedQty: '2.0000', receivedQty: '0.0000' },
      ]),
    ).toBe('PARTIALLY_RECEIVED');
  });

  it('marks the purchase order received when every line is filled', () => {
    expect(receiveQuantity('10.0000', '6.0000', '4.0000')).toBe('10.0000');
    expect(
      statusAfterReceipt([
        { orderedQty: '10.0000', receivedQty: '10.0000' },
        { orderedQty: '2.0000', receivedQty: '2.0000' },
      ]),
    ).toBe('RECEIVED');
  });

  it('rejects a quantity above the remaining amount on the line', () => {
    expect(() => receiveQuantity('10.0000', '8.0000', '3')).toThrow(
      InboundOverReceiptError,
    );
  });

  it('rejects another receipt when the line is already filled', () => {
    expect(() => receiveQuantity('10.0000', '10.0000', '0.0001')).toThrow(
      InboundOverReceiptError,
    );
  });

  it('stays partially received while any line is still open', () => {
    expect(
      statusAfterReceipt([
        { orderedQty: '10.0000', receivedQty: '10.0000' },
        { orderedQty: '2.0000', receivedQty: '1.0000' },
      ]),
    ).toBe('PARTIALLY_RECEIVED');
  });
});
