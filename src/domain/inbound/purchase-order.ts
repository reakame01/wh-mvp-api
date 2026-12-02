import { InboundInvalidTransitionError } from './inbound.errors';

export const PURCHASE_ORDER_STATUSES = [
  'DRAFT',
  'ORDERED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CANCELLED',
] as const;

export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export type PurchaseOrderLine = {
  id: string;
  lineNumber: number;
  productId: string;
  orderedQty: string;
  receivedQty: string;
};

export type PurchaseOrderHeader = {
  id: string;
  number: string;
  supplierId: string;
  status: PurchaseOrderStatus;
  expectedAt: Date | null;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
};

export type PurchaseOrder = PurchaseOrderHeader & {
  lines: PurchaseOrderLine[];
};

export function nextStatusOnSubmit(status: PurchaseOrderStatus): 'ORDERED' {
  if (status !== 'DRAFT') {
    throw new InboundInvalidTransitionError();
  }
  return 'ORDERED';
}

export function nextStatusOnCancel(
  status: PurchaseOrderStatus,
  hasGoodsReceipt: boolean,
): 'CANCELLED' {
  if (status === 'DRAFT' || (status === 'ORDERED' && !hasGoodsReceipt)) {
    return 'CANCELLED';
  }
  throw new InboundInvalidTransitionError();
}
