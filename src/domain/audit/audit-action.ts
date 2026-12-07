/**
 * Allowed audit actions, grouped by entity type (stage 7 spec 01).
 * Stage 8 adds STOCK_ADJUSTMENT_REVERSED under STOCK_MOVEMENT.
 */
export const AUDIT_ACTIONS_BY_ENTITY_TYPE = {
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

export type AuditEntityType = keyof typeof AUDIT_ACTIONS_BY_ENTITY_TYPE;

export type AuditAction =
  (typeof AUDIT_ACTIONS_BY_ENTITY_TYPE)[AuditEntityType][number];

export const AUDIT_ENTITY_TYPES = Object.keys(
  AUDIT_ACTIONS_BY_ENTITY_TYPE,
) as AuditEntityType[];

export const AUDIT_ACTIONS = Object.values(AUDIT_ACTIONS_BY_ENTITY_TYPE).flat();

/** Runtime pair check. The entry type allows any action with any entity type. */
export function isActionForEntityType(
  entityType: AuditEntityType,
  action: AuditAction,
): boolean {
  return (
    AUDIT_ACTIONS_BY_ENTITY_TYPE[entityType] as readonly AuditAction[]
  ).includes(action);
}
