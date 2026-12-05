import type { AuditActor } from '../../audit/audit-entry';
import type { PurchaseOrderStatus } from '../../../domain/inbound/purchase-order';

export const GOODS_RECEIPT_REPOSITORY = Symbol('GOODS_RECEIPT_REPOSITORY');

export type GoodsReceiptLine = {
  id: string;
  lineNumber: number;
  purchaseOrderLineId: string;
  productId: string;
  locationId: string;
  quantityReceived: string;
};

export type GoodsReceipt = {
  id: string;
  number: string;
  purchaseOrderId: string;
  purchaseOrderStatus: PurchaseOrderStatus;
  createdByUserId: string;
  createdAt: Date;
  lines: GoodsReceiptLine[];
};

export type GoodsReceiptHeader = Omit<GoodsReceipt, 'lines'>;

export type RecordGoodsReceiptLineInput = {
  purchaseOrderLineId: string;
  locationId: string;
  quantityReceived: string;
};

export type RecordGoodsReceiptInput = {
  purchaseOrderId: string;
  actor: AuditActor;
  idempotencyKey: string;
  lines: RecordGoodsReceiptLineInput[];
};

export type RecordGoodsReceiptFailure =
  | 'purchase_order_not_found'
  | 'invalid_transition'
  | 'line_not_found'
  | 'over_receipt'
  | 'location_not_found'
  | 'location_inactive'
  | 'product_not_found'
  | 'product_inactive'
  | 'idempotency_lost';

export type RecordGoodsReceiptResult =
  | { ok: true; replayed: boolean; receipt: GoodsReceipt }
  | { ok: false; reason: RecordGoodsReceiptFailure };

export interface GoodsReceiptRepositoryPort {
  findByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<GoodsReceipt | null>;
  record(input: RecordGoodsReceiptInput): Promise<RecordGoodsReceiptResult>;
}

export type GoodsReceiptListQuery = {
  page: number;
  pageSize: number;
  search?: string;
  purchaseOrderId?: string;
  sort?: string;
};

export interface GoodsReceiptQueryPort {
  findById(id: string): Promise<GoodsReceipt | null>;
  list(
    query: GoodsReceiptListQuery,
  ): Promise<{ items: GoodsReceiptHeader[]; total: number }>;
}
