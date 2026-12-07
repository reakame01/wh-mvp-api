import type { AdjustmentReasonCode } from '../../../domain/stock/adjustment-reason';
import type { StockMovement } from '../../../domain/stock/stock-movement';
import type { AuditActor } from '../../audit/audit-entry';
import type { StockMovementReaderPort } from './stock-movement-reader.port';

export const STOCK_REVERSAL_REPOSITORY = Symbol('STOCK_REVERSAL_REPOSITORY');

export type PersistReversalInput = {
  target: {
    id: string;
    productId: string;
    locationId: string;
    quantityDelta: string;
    reasonCode: AdjustmentReasonCode | null;
  };
  note: string;
  actor: AuditActor;
};

export type PersistReversalReason =
  | 'already_reversed'
  | 'product_inactive'
  | 'location_inactive'
  | 'insufficient';

export type PersistReversalResult =
  | { ok: true; movement: StockMovement }
  | { ok: false; reason: PersistReversalReason };

export interface StockReversalRepositoryPort extends StockMovementReaderPort {
  /**
   * Lock the original bin, append one reversal, and update on_hand.
   * A unique conflict on the reversal link or derived key is already_reversed.
   */
  persistReversal(input: PersistReversalInput): Promise<PersistReversalResult>;
}
