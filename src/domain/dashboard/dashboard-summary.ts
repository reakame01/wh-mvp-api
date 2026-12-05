export const DASHBOARD_CURRENCY = 'THB';
export const DASHBOARD_LIST_LIMIT = 10;

export const OPEN_PURCHASE_ORDER_STATUSES = [
  'ORDERED',
  'PARTIALLY_RECEIVED',
] as const;
export const OPEN_SALES_ORDER_STATUSES = [
  'CONFIRMED',
  'ALLOCATED',
  'PICKED',
] as const;
export const OPEN_TRANSFER_STATUSES = ['DRAFT', 'IN_TRANSIT'] as const;

export type OpenPurchaseOrderStatus =
  (typeof OPEN_PURCHASE_ORDER_STATUSES)[number];
export type OpenSalesOrderStatus = (typeof OPEN_SALES_ORDER_STATUSES)[number];
export type OpenTransferStatus = (typeof OPEN_TRANSFER_STATUSES)[number];

export type DashboardLowStockItem = {
  productId: string;
  sku: string;
  name: string;
  available: string;
  reorderPoint: string;
};

export type DashboardMovement = {
  id: string;
  type: string;
  quantityDelta: string;
  productId: string;
  sku: string;
  locationId: string;
  locationCode: string;
  createdAt: Date;
};

/** Exact values from one read-only snapshot, before money is rounded. */
export type DashboardRawSummary = {
  asOf: Date;
  warehouseId: string | null;
  onHandValue: string;
  inTransitValue: string;
  productsWithStockWithoutCost: number;
  lowStock: { count: number; items: DashboardLowStockItem[] };
  recentMovements: DashboardMovement[];
  openDocuments: {
    purchaseOrders: Partial<Record<OpenPurchaseOrderStatus, number>>;
    salesOrders: Partial<Record<OpenSalesOrderStatus, number>>;
    transfers: Partial<Record<OpenTransferStatus, number>>;
  };
  consistency: { isolation: string; readOnly: string };
};

export type DashboardMovementResponse = Omit<DashboardMovement, 'createdAt'> & {
  createdAt: string;
};

export type DashboardSummary = {
  asOf: string;
  currency: typeof DASHBOARD_CURRENCY;
  warehouseId: string | null;
  stockValue: {
    onHand: string;
    inTransit: string;
    productsWithStockWithoutCost: number;
  };
  lowStock: { count: number; items: DashboardLowStockItem[] };
  recentMovements: DashboardMovementResponse[];
  openDocuments: {
    purchaseOrders: Record<OpenPurchaseOrderStatus, number>;
    salesOrders: Record<OpenSalesOrderStatus, number>;
    transfers: Record<OpenTransferStatus, number>;
  };
};
