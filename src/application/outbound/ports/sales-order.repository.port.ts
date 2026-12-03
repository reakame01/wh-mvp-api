import type {
  SalesOrder,
  SalesOrderHeader,
  SalesOrderStatus,
} from '../../../domain/outbound/sales-order';

export const SALES_ORDER_REPOSITORY = Symbol('SALES_ORDER_REPOSITORY');

export type CreateSalesOrderLineInput = {
  productId: string;
  orderedQty: string;
};

export type CreateSalesOrderPersistInput = {
  customerId: string;
  warehouseId: string;
  requestedShipAt: Date | null;
  createdByUserId: string;
  idempotencyKey: string;
  lines: CreateSalesOrderLineInput[];
};

export type CreateSalesOrderFailure =
  | 'customer_not_found'
  | 'customer_inactive'
  | 'warehouse_not_found'
  | 'warehouse_inactive'
  | 'product_not_found'
  | 'product_inactive'
  | 'idempotency_lost';

export type CreateSalesOrderPersistResult =
  | { ok: true; replayed: boolean; order: SalesOrder }
  | { ok: false; reason: CreateSalesOrderFailure };

export interface SalesOrderRepositoryPort {
  findByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<SalesOrder | null>;
  create(
    input: CreateSalesOrderPersistInput,
  ): Promise<CreateSalesOrderPersistResult>;
}

export type ConfirmFailure = 'customer_inactive' | 'product_inactive';

export type ConfirmResult =
  { ok: true; order: SalesOrder } | { ok: false; reason: ConfirmFailure };

export interface SalesOrderTransitionPort {
  findById(id: string): Promise<SalesOrder | null>;
  confirmIfDraft(id: string): Promise<ConfirmResult | null>;
  cancelIfAllowed(id: string): Promise<SalesOrder | null>;
}

export type SalesOrderListQuery = {
  page: number;
  pageSize: number;
  search?: string;
  status?: SalesOrderStatus;
  customerId?: string;
  warehouseId?: string;
  sort?: string;
};

export interface SalesOrderQueryPort {
  findById(id: string): Promise<SalesOrder | null>;
  list(
    query: SalesOrderListQuery,
  ): Promise<{ items: SalesOrderHeader[]; total: number }>;
}
