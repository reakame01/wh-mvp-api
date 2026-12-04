import { TransferInvalidTransitionError } from './transfer.errors';

export const STOCK_TRANSFER_STATUSES = [
  'DRAFT',
  'IN_TRANSIT',
  'RECEIVED',
  'CANCELLED',
] as const;

export type StockTransferStatus = (typeof STOCK_TRANSFER_STATUSES)[number];

export type StockTransferLine = {
  id: string;
  lineNumber: number;
  productId: string;
  productSku: string;
  fromLocationId: string;
  fromLocationCode: string;
  toLocationId: string;
  toLocationCode: string;
  quantity: string;
};

export type StockTransferHeader = {
  id: string;
  number: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  status: StockTransferStatus;
  note: string | null;
  createdByUserId: string;
  dispatchedByUserId: string | null;
  dispatchedAt: Date | null;
  receivedByUserId: string | null;
  receivedAt: Date | null;
  cancelledByUserId: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type StockTransfer = StockTransferHeader & {
  lines: StockTransferLine[];
};

export function nextStatusOnCancel(status: StockTransferStatus): 'CANCELLED' {
  if (status !== 'DRAFT') {
    throw new TransferInvalidTransitionError();
  }
  return 'CANCELLED';
}

export function nextStatusOnDispatch(
  status: StockTransferStatus,
): 'IN_TRANSIT' {
  if (status !== 'DRAFT') {
    throw new TransferInvalidTransitionError();
  }
  return 'IN_TRANSIT';
}

export function nextStatusOnReceive(
  status: StockTransferStatus,
): 'RECEIVED' {
  if (status !== 'IN_TRANSIT') {
    throw new TransferInvalidTransitionError();
  }
  return 'RECEIVED';
}
