import {
  AUDIT_ACTIONS,
  AUDIT_ACTIONS_BY_ENTITY_TYPE,
  AUDIT_ENTITY_TYPES,
  isActionForEntityType,
} from './audit-action';

/**
 * Stage 7 spec 01 action table. Each action belongs to exactly one entity type.
 */
const EXPECTED_ACTIONS = {
  USER: ['USER_CREATED'],
  AUTH: ['AUTH_LOGIN_SUCCEEDED', 'AUTH_LOGIN_FAILED', 'AUTH_LOGOUT'],
  CATEGORY: ['CATEGORY_CREATED', 'CATEGORY_UPDATED'],
  SUPPLIER: ['SUPPLIER_CREATED', 'SUPPLIER_UPDATED'],
  CUSTOMER: ['CUSTOMER_CREATED', 'CUSTOMER_UPDATED'],
  WAREHOUSE: ['WAREHOUSE_CREATED', 'WAREHOUSE_UPDATED'],
  LOCATION: ['LOCATION_CREATED', 'LOCATION_UPDATED'],
  PRODUCT: ['PRODUCT_CREATED', 'PRODUCT_UPDATED'],
  STOCK_MOVEMENT: ['STOCK_ADJUSTED', 'STOCK_ADJUSTMENT_REVERSED'],
  PURCHASE_ORDER: [
    'PURCHASE_ORDER_CREATED',
    'PURCHASE_ORDER_SUBMITTED',
    'PURCHASE_ORDER_CANCELLED',
  ],
  GOODS_RECEIPT: ['GOODS_RECEIPT_RECORDED'],
  SALES_ORDER: [
    'SALES_ORDER_CREATED',
    'SALES_ORDER_CONFIRMED',
    'SALES_ORDER_ALLOCATED',
    'SALES_ORDER_PICKED',
    'SALES_ORDER_SHIPPED',
    'SALES_ORDER_CANCELLED',
  ],
  STOCK_TRANSFER: [
    'STOCK_TRANSFER_CREATED',
    'STOCK_TRANSFER_DISPATCHED',
    'STOCK_TRANSFER_RECEIVED',
    'STOCK_TRANSFER_CANCELLED',
  ],
} as const;

describe('audit action catalog', () => {
  it('lists every stage 7 entity type and action exactly once', () => {
    expect([...AUDIT_ENTITY_TYPES]).toEqual(Object.keys(EXPECTED_ACTIONS));
    expect(AUDIT_ACTIONS_BY_ENTITY_TYPE).toEqual(EXPECTED_ACTIONS);

    const grouped = Object.values(AUDIT_ACTIONS_BY_ENTITY_TYPE).flat();
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...AUDIT_ACTIONS]).toEqual(grouped);
  });
});

describe('isActionForEntityType', () => {
  it('accepts an action that belongs to the entity type', () => {
    expect(isActionForEntityType('STOCK_MOVEMENT', 'STOCK_ADJUSTED')).toBe(
      true,
    );
  });

  it('rejects an action that belongs to another entity type', () => {
    expect(isActionForEntityType('AUTH', 'STOCK_ADJUSTED')).toBe(false);
  });
});
