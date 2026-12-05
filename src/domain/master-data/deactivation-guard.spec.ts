import {
  LocationHasStockError,
  ProductHasOpenPurchaseOrdersError,
  ProductHasStockError,
} from './master-data.errors';
import {
  locationDeactivationBlock,
  productDeactivationBlock,
} from './deactivation-guard';

const clear = {
  onHand: '0.0000',
  reserved: '0.0000',
  inTransit: '0.0000',
};

describe('deactivation guard', () => {
  it('blocks a product that has on-hand stock and reports all three totals', () => {
    const hold = { ...clear, onHand: '5.0000' };
    const error = productDeactivationBlock(hold, []);
    expect(error).toBeInstanceOf(ProductHasStockError);
    expect(error?.details).toEqual(hold);
  });

  it('blocks a product that only has reserved stock', () => {
    const hold = { ...clear, reserved: '2.0000' };
    const error = productDeactivationBlock(hold, []);
    expect(error).toBeInstanceOf(ProductHasStockError);
    expect(error?.details).toEqual(hold);
  });

  it('blocks a product that only has in-transit stock', () => {
    const hold = { ...clear, inTransit: '3.0000' };
    const error = productDeactivationBlock(hold, []);
    expect(error).toBeInstanceOf(ProductHasStockError);
    expect(error?.details).toEqual(hold);
  });

  it('lets a product with zero balances and no open purchase orders through', () => {
    expect(productDeactivationBlock(clear, [])).toBeNull();
  });

  it('prefers the stock error when an open purchase order also exists', () => {
    const hold = { ...clear, onHand: '1.0000' };
    const error = productDeactivationBlock(hold, [
      { id: 'po-1', number: 'PO-1' },
    ]);
    expect(error).toBeInstanceOf(ProductHasStockError);
  });

  it('blocks a product on open purchase orders and keeps only the first ten ids', () => {
    const orders = Array.from({ length: 12 }, (_, index) => ({
      id: `po-${index + 1}`,
      number: `PO-${String(index + 1).padStart(2, '0')}`,
    })).reverse();
    const error = productDeactivationBlock(clear, orders);
    expect(error).toBeInstanceOf(ProductHasOpenPurchaseOrdersError);
    expect(error?.details).toEqual({
      count: 12,
      purchaseOrderIds: Array.from(
        { length: 10 },
        (_, index) => `po-${index + 1}`,
      ),
    });
  });

  it('blocks a location with stock and ignores purchase orders', () => {
    const hold = { ...clear, inTransit: '1.5000' };
    const error = locationDeactivationBlock(hold);
    expect(error).toBeInstanceOf(LocationHasStockError);
    expect(error?.details).toEqual(hold);
    expect(locationDeactivationBlock(clear)).toBeNull();
  });
});
