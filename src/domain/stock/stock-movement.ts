import type { AdjustmentReasonCode } from './adjustment-reason';

export type StockMovementType = 'ADJUSTMENT' | 'RECEIPT';

export type StockMovement = {
  id: string;
  productId: string;
  locationId: string;
  type: StockMovementType;
  /** Signed exact decimal as string. */
  quantityDelta: string;
  reasonCode: AdjustmentReasonCode | null;
  note: string | null;
  /** Set for RECEIPT rows. Absent on adjustment fixtures that predate receipts. */
  goodsReceiptLineId?: string | null;
  createdByUserId: string;
  idempotencyKey: string;
  createdAt: Date;
};
