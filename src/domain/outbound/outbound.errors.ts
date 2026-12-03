export class OutboundError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'OutboundError';
  }
}

export class OutboundInvalidInputError extends OutboundError {
  constructor(message = 'Invalid outbound input') {
    super('OUTBOUND_INVALID_INPUT', message);
  }
}

export class OutboundInsufficientStockError extends OutboundError {
  constructor() {
    super(
      'OUTBOUND_INSUFFICIENT_STOCK',
      'Available stock cannot cover every sales order line',
    );
  }
}

export class OutboundInvalidTransitionError extends OutboundError {
  constructor(message = 'Sales order transition is not allowed') {
    super('OUTBOUND_INVALID_TRANSITION', message);
  }
}

export class SalesOrderNotFoundError extends OutboundError {
  constructor() {
    super('SALES_ORDER_NOT_FOUND', 'Sales order not found');
  }
}

export class CustomerInactiveError extends OutboundError {
  constructor() {
    super(
      'CUSTOMER_INACTIVE',
      'Cannot create a sales order for an inactive customer',
    );
  }
}

export class WarehouseInactiveError extends OutboundError {
  constructor() {
    super(
      'WAREHOUSE_INACTIVE',
      'Cannot create a sales order for an inactive warehouse',
    );
  }
}

export class ProductInactiveError extends OutboundError {
  constructor() {
    super('PRODUCT_INACTIVE', 'Cannot order an inactive product');
  }
}

export class OutboundConcurrencyConflictError extends OutboundError {
  constructor() {
    super(
      'CONCURRENCY_CONFLICT',
      'Concurrent update conflict; retry the request',
    );
  }
}
