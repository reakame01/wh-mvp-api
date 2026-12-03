import { OutboundInvalidTransitionError } from './outbound.errors';

export const SALES_ORDER_STATUSES = [
  'DRAFT',
  'CONFIRMED',
  'ALLOCATED',
  'PICKED',
  'SHIPPED',
  'CANCELLED',
] as const;

export type SalesOrderStatus = (typeof SALES_ORDER_STATUSES)[number];

export type SalesOrderLine = {
  id: string;
  lineNumber: number;
  productId: string;
  orderedQty: string;
};

export type SalesOrderHeader = {
  id: string;
  number: string;
  customerId: string;
  warehouseId: string;
  status: SalesOrderStatus;
  requestedShipAt: Date | null;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
};

export type SalesOrder = SalesOrderHeader & {
  lines: SalesOrderLine[];
};

export function nextStatusOnConfirm(status: SalesOrderStatus): 'CONFIRMED' {
  if (status !== 'DRAFT') {
    throw new OutboundInvalidTransitionError();
  }
  return 'CONFIRMED';
}

export function nextStatusOnCancel(status: SalesOrderStatus): 'CANCELLED' {
  if (status === 'DRAFT' || status === 'CONFIRMED') {
    return 'CANCELLED';
  }
  throw new OutboundInvalidTransitionError();
}
