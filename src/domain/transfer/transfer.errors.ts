export class TransferError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'TransferError';
  }
}

export class TransferInvalidInputError extends TransferError {
  constructor(message = 'Invalid transfer input') {
    super('TRANSFER_INVALID_INPUT', message);
  }
}

export class TransferInvalidTransitionError extends TransferError {
  constructor(message = 'Transfer transition is not allowed') {
    super('TRANSFER_INVALID_TRANSITION', message);
  }
}

export class TransferNotFoundError extends TransferError {
  constructor() {
    super('TRANSFER_NOT_FOUND', 'Stock transfer not found');
  }
}

export class WarehouseInactiveError extends TransferError {
  constructor() {
    super(
      'WAREHOUSE_INACTIVE',
      'Cannot create a transfer for an inactive warehouse',
    );
  }
}

export class ProductInactiveError extends TransferError {
  constructor() {
    super('PRODUCT_INACTIVE', 'Cannot transfer an inactive product');
  }
}

export class LocationInactiveError extends TransferError {
  constructor() {
    super('LOCATION_INACTIVE', 'Cannot transfer from or to an inactive bin');
  }
}

export class TransferInsufficientStockError extends TransferError {
  constructor() {
    super(
      'TRANSFER_INSUFFICIENT_STOCK',
      'Available stock cannot cover every transfer line',
    );
  }
}

export class TransferConcurrencyConflictError extends TransferError {
  constructor() {
    super(
      'CONCURRENCY_CONFLICT',
      'Concurrent update conflict; retry the request',
    );
  }
}
