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
} as const satisfies Record<
  string,
  { entityType: AuditEntityType; action: AuditAction }
>;
