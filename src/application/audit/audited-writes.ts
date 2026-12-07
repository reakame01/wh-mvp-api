import type {
  AuditAction,
  AuditEntityType,
} from '../../domain/audit/audit-action';

/**
 * One business write maps to exactly one audit action.
 * Repositories spread the matching entry into writeAudit.
 */
export const AUDITED_WRITES = {
  'stock.adjust': {
    entityType: 'STOCK_MOVEMENT',
    action: 'STOCK_ADJUSTED',
  },
  'stock.reverse': {
    entityType: 'STOCK_MOVEMENT',
    action: 'STOCK_ADJUSTMENT_REVERSED',
  },
  'purchaseOrder.create': {
    entityType: 'PURCHASE_ORDER',
    action: 'PURCHASE_ORDER_CREATED',
  },
  'purchaseOrder.submit': {
    entityType: 'PURCHASE_ORDER',
    action: 'PURCHASE_ORDER_SUBMITTED',
  },
  'purchaseOrder.cancel': {
    entityType: 'PURCHASE_ORDER',
    action: 'PURCHASE_ORDER_CANCELLED',
  },
  'goodsReceipt.record': {
    entityType: 'GOODS_RECEIPT',
    action: 'GOODS_RECEIPT_RECORDED',
  },
  'salesOrder.create': {
    entityType: 'SALES_ORDER',
    action: 'SALES_ORDER_CREATED',
  },
  'salesOrder.confirm': {
    entityType: 'SALES_ORDER',
    action: 'SALES_ORDER_CONFIRMED',
  },
  'salesOrder.allocate': {
    entityType: 'SALES_ORDER',
    action: 'SALES_ORDER_ALLOCATED',
  },
  'salesOrder.pick': {
    entityType: 'SALES_ORDER',
    action: 'SALES_ORDER_PICKED',
  },
  'salesOrder.ship': {
    entityType: 'SALES_ORDER',
    action: 'SALES_ORDER_SHIPPED',
  },
  'salesOrder.cancel': {
    entityType: 'SALES_ORDER',
    action: 'SALES_ORDER_CANCELLED',
  },
  'stockTransfer.create': {
    entityType: 'STOCK_TRANSFER',
    action: 'STOCK_TRANSFER_CREATED',
  },
  'stockTransfer.dispatch': {
    entityType: 'STOCK_TRANSFER',
    action: 'STOCK_TRANSFER_DISPATCHED',
  },
  'stockTransfer.receive': {
    entityType: 'STOCK_TRANSFER',
    action: 'STOCK_TRANSFER_RECEIVED',
  },
  'stockTransfer.cancel': {
    entityType: 'STOCK_TRANSFER',
    action: 'STOCK_TRANSFER_CANCELLED',
  },
  'category.create': {
    entityType: 'CATEGORY',
    action: 'CATEGORY_CREATED',
  },
  'category.update': {
    entityType: 'CATEGORY',
    action: 'CATEGORY_UPDATED',
  },
  'supplier.create': {
    entityType: 'SUPPLIER',
    action: 'SUPPLIER_CREATED',
  },
  'supplier.update': {
    entityType: 'SUPPLIER',
    action: 'SUPPLIER_UPDATED',
  },
  'customer.create': {
    entityType: 'CUSTOMER',
    action: 'CUSTOMER_CREATED',
  },
  'customer.update': {
    entityType: 'CUSTOMER',
    action: 'CUSTOMER_UPDATED',
  },
  'warehouse.create': {
    entityType: 'WAREHOUSE',
    action: 'WAREHOUSE_CREATED',
  },
  'warehouse.update': {
    entityType: 'WAREHOUSE',
    action: 'WAREHOUSE_UPDATED',
  },
  'location.create': {
    entityType: 'LOCATION',
    action: 'LOCATION_CREATED',
  },
  'location.update': {
    entityType: 'LOCATION',
    action: 'LOCATION_UPDATED',
  },
  'product.create': {
    entityType: 'PRODUCT',
    action: 'PRODUCT_CREATED',
  },
  'product.update': {
    entityType: 'PRODUCT',
    action: 'PRODUCT_UPDATED',
  },
  'user.create': {
    entityType: 'USER',
    action: 'USER_CREATED',
  },
  'auth.loginSucceeded': {
    entityType: 'AUTH',
    action: 'AUTH_LOGIN_SUCCEEDED',
  },
  'auth.loginFailed': {
    entityType: 'AUTH',
    action: 'AUTH_LOGIN_FAILED',
  },
  'auth.logout': {
    entityType: 'AUTH',
    action: 'AUTH_LOGOUT',
  },
} as const satisfies Record<
  string,
  { entityType: AuditEntityType; action: AuditAction }
>;
