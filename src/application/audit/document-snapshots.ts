export type AuditSnapshot = {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function statusChange(before: string, after: string): AuditSnapshot {
  return {
    before: { status: before },
    after: { status: after },
  };
}

export function adjustmentSnapshot(input: {
  productId: string;
  locationId: string;
  type: string;
  quantityDelta: string;
  countedQuantity?: string | null;
  reversesMovementId?: string | null;
  reasonCode: string | null;
  note: string | null;
}): AuditSnapshot {
  return {
    before: null,
    after: {
      productId: input.productId,
      locationId: input.locationId,
      type: input.type,
      quantityDelta: input.quantityDelta,
      ...(input.countedQuantity != null
        ? { countedQuantity: input.countedQuantity }
        : {}),
      ...(input.reversesMovementId != null
        ? { reversesMovementId: input.reversesMovementId }
        : {}),
      reasonCode: input.reasonCode,
      note: input.note,
    },
  };
}

export function purchaseOrderCreatedSnapshot(input: {
  number: string;
  supplierId: string;
  status: string;
  expectedAt: Date | null;
  lineCount: number;
}): AuditSnapshot {
  return {
    before: null,
    after: {
      number: input.number,
      supplierId: input.supplierId,
      status: input.status,
      expectedAt: iso(input.expectedAt),
      lineCount: input.lineCount,
    },
  };
}

export function purchaseOrderSubmittedSnapshot(): AuditSnapshot {
  return statusChange('DRAFT', 'ORDERED');
}

export function purchaseOrderCancelledSnapshot(
  previousStatus: string,
): AuditSnapshot {
  return statusChange(previousStatus, 'CANCELLED');
}

export function goodsReceiptSnapshot(input: {
  purchaseOrderId: string;
  lines: ReadonlyArray<{
    productId: string;
    locationId: string;
    quantity: string;
  }>;
}): AuditSnapshot {
  return {
    before: null,
    after: {
      purchaseOrderId: input.purchaseOrderId,
      lines: input.lines.map((line) => ({
        productId: line.productId,
        locationId: line.locationId,
        quantity: line.quantity,
      })),
    },
  };
}

export function purchaseOrderStatusMetadata(
  before: string,
  after: string,
): { before: string; after: string } {
  return { before, after };
}

export function salesOrderCreatedSnapshot(input: {
  number: string;
  customerId: string;
  warehouseId: string;
  status: string;
  requestedShipAt: Date | null;
  lineCount: number;
}): AuditSnapshot {
  return {
    before: null,
    after: {
      number: input.number,
      customerId: input.customerId,
      warehouseId: input.warehouseId,
      status: input.status,
      requestedShipAt: iso(input.requestedShipAt),
      lineCount: input.lineCount,
    },
  };
}

export function salesOrderConfirmedSnapshot(): AuditSnapshot {
  return statusChange('DRAFT', 'CONFIRMED');
}

export function salesOrderAllocatedSnapshot(): AuditSnapshot {
  return statusChange('CONFIRMED', 'ALLOCATED');
}

export function salesOrderPickedSnapshot(): AuditSnapshot {
  return statusChange('ALLOCATED', 'PICKED');
}

export function salesOrderShippedSnapshot(): AuditSnapshot {
  return statusChange('PICKED', 'SHIPPED');
}

export function salesOrderCancelledSnapshot(
  previousStatus: string,
): AuditSnapshot {
  return statusChange(previousStatus, 'CANCELLED');
}

export function stockTransferCreatedSnapshot(input: {
  number: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  status: string;
  note: string | null;
  lineCount: number;
}): AuditSnapshot {
  return {
    before: null,
    after: {
      number: input.number,
      fromWarehouseId: input.fromWarehouseId,
      toWarehouseId: input.toWarehouseId,
      status: input.status,
      note: input.note,
      lineCount: input.lineCount,
    },
  };
}

export function stockTransferDispatchedSnapshot(input: {
  dispatchedByUserId: string;
  dispatchedAt: Date;
}): AuditSnapshot {
  return {
    before: {
      status: 'DRAFT',
      dispatchedByUserId: null,
      dispatchedAt: null,
    },
    after: {
      status: 'IN_TRANSIT',
      dispatchedByUserId: input.dispatchedByUserId,
      dispatchedAt: input.dispatchedAt.toISOString(),
    },
  };
}

export function stockTransferReceivedSnapshot(input: {
  receivedByUserId: string;
  receivedAt: Date;
}): AuditSnapshot {
  return {
    before: {
      status: 'IN_TRANSIT',
      receivedByUserId: null,
      receivedAt: null,
    },
    after: {
      status: 'RECEIVED',
      receivedByUserId: input.receivedByUserId,
      receivedAt: input.receivedAt.toISOString(),
    },
  };
}

export function stockTransferCancelledSnapshot(input: {
  cancelledByUserId: string;
  cancelledAt: Date;
}): AuditSnapshot {
  return {
    before: {
      status: 'DRAFT',
      cancelledByUserId: null,
      cancelledAt: null,
    },
    after: {
      status: 'CANCELLED',
      cancelledByUserId: input.cancelledByUserId,
      cancelledAt: input.cancelledAt.toISOString(),
    },
  };
}
