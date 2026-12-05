import type { AuditActor } from '../../audit/audit-entry';
import type {
  StockTransfer,
  StockTransferHeader,
  StockTransferStatus,
} from '../../../domain/transfer/stock-transfer';

export const STOCK_TRANSFER_REPOSITORY = Symbol('STOCK_TRANSFER_REPOSITORY');

export type CreateTransferLineInput = {
  productId: string;
  fromLocationId: string;
  toLocationId: string;
  quantity: string;
};

export type CreateTransferPersistInput = {
  fromWarehouseId: string;
  toWarehouseId: string;
  note: string | null;
  actor: AuditActor;
  idempotencyKey: string;
  lines: CreateTransferLineInput[];
};

export type CreateTransferFailure =
  | 'warehouse_not_found'
  | 'warehouse_inactive'
  | 'product_not_found'
  | 'product_inactive'
  | 'location_not_found'
  | 'location_inactive'
  | 'location_wrong_warehouse'
  | 'idempotency_lost';

export type CreateTransferPersistResult =
  | { ok: true; replayed: boolean; transfer: StockTransfer }
  | { ok: false; reason: CreateTransferFailure; detail?: string };

export interface StockTransferRepositoryPort {
  findByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<StockTransfer | null>;
  create(
    input: CreateTransferPersistInput,
  ): Promise<CreateTransferPersistResult>;
}

export interface StockTransferTransitionPort {
  findById(id: string): Promise<StockTransfer | null>;
  cancelIfDraft(id: string, actor: AuditActor): Promise<StockTransfer | null>;
}

export type StockTransferListQuery = {
  page: number;
  pageSize: number;
  search?: string;
  status?: StockTransferStatus;
  fromWarehouseId?: string;
  toWarehouseId?: string;
  productId?: string;
  sort?: string;
};

export interface StockTransferQueryPort {
  findById(id: string): Promise<StockTransfer | null>;
  list(
    query: StockTransferListQuery,
  ): Promise<{ items: StockTransferHeader[]; total: number }>;
}

export type DispatchTransferFailure =
  'product_inactive' | 'location_inactive' | 'insufficient';

export type DispatchTransferResult =
  | { ok: true; transfer: StockTransfer }
  | { ok: false; reason: DispatchTransferFailure };

export interface StockTransferFulfilmentPort {
  findById(id: string): Promise<StockTransfer | null>;
  dispatchIfDraft(
    id: string,
    actor: AuditActor,
  ): Promise<DispatchTransferResult | null>;
  receiveIfInTransit(
    id: string,
    actor: AuditActor,
  ): Promise<StockTransfer | null>;
}
