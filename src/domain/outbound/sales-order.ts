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

export const ALLOCATION_STATUSES = ['ACTIVE', 'RELEASED', 'CONSUMED'] as const;

export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];

export type SalesOrderAllocation = {
  id: string;
  salesOrderLineId: string;
  lineNumber: number;
  productId: string;
  locationId: string;
  locationCode: string;
  quantity: string;
  status: AllocationStatus;
};

export type SalesOrderWithAllocations = SalesOrder & {
  allocations: SalesOrderAllocation[];
};

export type ShippedAllocation = SalesOrderAllocation & {
  movementId: string;
};

export type SalesOrderShipment = SalesOrder & {
  allocations: ShippedAllocation[];
};

export type PickListItem = {
  allocationId: string;
  lineNumber: number;
  productId: string;
  sku: string;
  locationId: string;
  locationCode: string;
  quantity: string;
};

export type PickList = {
  salesOrderId: string;
  status: SalesOrderStatus;
  items: PickListItem[];
};

export function nextStatusOnConfirm(status: SalesOrderStatus): 'CONFIRMED' {
  if (status !== 'DRAFT') {
    throw new OutboundInvalidTransitionError();
  }
  return 'CONFIRMED';
}

export function nextStatusOnCancel(status: SalesOrderStatus): 'CANCELLED' {
  if (
    status === 'DRAFT' ||
    status === 'CONFIRMED' ||
    status === 'ALLOCATED' ||
    status === 'PICKED'
  ) {
    return 'CANCELLED';
  }
  throw new OutboundInvalidTransitionError();
}

export function nextStatusOnAllocate(status: SalesOrderStatus): 'ALLOCATED' {
  if (status !== 'CONFIRMED') {
    throw new OutboundInvalidTransitionError();
  }
  return 'ALLOCATED';
}

export function nextStatusOnPick(status: SalesOrderStatus): 'PICKED' {
  if (status !== 'ALLOCATED') {
    throw new OutboundInvalidTransitionError();
  }
  return 'PICKED';
}

export function nextStatusOnShip(status: SalesOrderStatus): 'SHIPPED' {
  if (status !== 'PICKED') {
    throw new OutboundInvalidTransitionError();
  }
  return 'SHIPPED';
}
