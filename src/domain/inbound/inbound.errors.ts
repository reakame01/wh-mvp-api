export class InboundError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'InboundError';
  }
}

export class InboundInvalidInputError extends InboundError {
  constructor(message = 'Invalid inbound input') {
    super('INBOUND_INVALID_INPUT', message);
  }
}

export class InboundInvalidTransitionError extends InboundError {
  constructor(message = 'Purchase order transition is not allowed') {
    super('INBOUND_INVALID_TRANSITION', message);
  }
}

export class PurchaseOrderNotFoundError extends InboundError {
  constructor() {
    super('PURCHASE_ORDER_NOT_FOUND', 'Purchase order not found');
  }
}

export class SupplierInactiveError extends InboundError {
  constructor() {
    super(
      'SUPPLIER_INACTIVE',
      'Cannot create a purchase order for an inactive supplier',
    );
  }
}

export class ProductInactiveForInboundError extends InboundError {
  constructor() {
    super('PRODUCT_INACTIVE', 'Cannot order an inactive product');
  }
}

export class InboundOverReceiptError extends InboundError {
  constructor() {
    super(
      'INBOUND_OVER_RECEIPT',
      'Quantity received exceeds the remaining quantity on the purchase order line',
    );
  }
}

export class PurchaseOrderLineNotFoundError extends InboundError {
  constructor() {
    super(
      'PURCHASE_ORDER_LINE_NOT_FOUND',
      'Purchase order line not found on this purchase order',
    );
  }
}

export class GoodsReceiptNotFoundError extends InboundError {
  constructor() {
    super('GOODS_RECEIPT_NOT_FOUND', 'Goods receipt not found');
  }
}

export class LocationInactiveForReceiptError extends InboundError {
  constructor() {
    super('LOCATION_INACTIVE', 'Cannot receive into an inactive location');
  }
}

export class ProductInactiveForReceiptError extends InboundError {
  constructor() {
    super('PRODUCT_INACTIVE', 'Cannot receive an inactive product');
  }
}

export class InboundConcurrencyConflictError extends InboundError {
  constructor() {
    super(
      'CONCURRENCY_CONFLICT',
      'Concurrent update conflict; retry the request',
    );
  }
}
