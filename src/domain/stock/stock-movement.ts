import type { AdjustmentReasonCode } from './adjustment-reason';

export type StockMovementType =
  'ADJUSTMENT' | 'RECEIPT' | 'ISSUE' | 'TRANSFER_OUT' | 'TRANSFER_IN';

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
  /** Set for ISSUE rows. Absent on movements that predate outbound shipments. */
  stockAllocationId?: string | null;
  /** Set for TRANSFER_OUT and TRANSFER_IN rows. Absent on movements that predate transfers. */
  stockTransferLineId?: string | null;
  /** Set by a count adjustment. Null until a count is posted. */
  countedQuantity?: string | null;
  /** Set on a reversal. Null on every other movement. */
  reversesMovementId?: string | null;
  /** Id of the reversal, when one exists. Always null until movement reads fill it. */
  reversedByMovementId?: string | null;
  createdByUserId: string;
  idempotencyKey: string;
  createdAt: Date;
};
