import type { AuditActor } from '../../audit/audit-entry';
import type {
  PurchaseOrder,
  PurchaseOrderHeader,
  PurchaseOrderStatus,
} from '../../../domain/inbound/purchase-order';

export const PURCHASE_ORDER_REPOSITORY = Symbol('PURCHASE_ORDER_REPOSITORY');

export type CreatePurchaseOrderLineInput = {
  productId: string;
  orderedQty: string;
};

export type CreatePurchaseOrderPersistInput = {
  supplierId: string;
  expectedAt: Date | null;
  actor: AuditActor;
  idempotencyKey: string;
  lines: CreatePurchaseOrderLineInput[];
};

export type CreatePurchaseOrderFailure =
  | 'supplier_not_found'
  | 'supplier_inactive'
  | 'product_not_found'
  | 'product_inactive'
  | 'idempotency_lost';

export type CreatePurchaseOrderPersistResult =
  | { ok: true; replayed: boolean; order: PurchaseOrder }
  | { ok: false; reason: CreatePurchaseOrderFailure };

export interface PurchaseOrderRepositoryPort {
  findByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<PurchaseOrder | null>;
  create(
    input: CreatePurchaseOrderPersistInput,
  ): Promise<CreatePurchaseOrderPersistResult>;
}

export interface PurchaseOrderTransitionPort {
  findById(id: string): Promise<PurchaseOrder | null>;
  hasGoodsReceipt(purchaseOrderId: string): Promise<boolean>;
  submitIfDraft(id: string, actor: AuditActor): Promise<PurchaseOrder | null>;
  cancelIfAllowed(id: string, actor: AuditActor): Promise<PurchaseOrder | null>;
}

export type PurchaseOrderListQuery = {
  page: number;
  pageSize: number;
  search?: string;
  status?: PurchaseOrderStatus;
  supplierId?: string;
  sort?: string;
};

export interface PurchaseOrderQueryPort {
  findById(id: string): Promise<PurchaseOrder | null>;
  list(
    query: PurchaseOrderListQuery,
  ): Promise<{ items: PurchaseOrderHeader[]; total: number }>;
}
