export class StockError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'StockError';
  }
}

export class InvalidStockInputError extends StockError {
  constructor(message = 'Invalid stock input') {
    super('STOCK_INVALID_INPUT', message);
  }
}

export class StockInsufficientError extends StockError {
  constructor() {
    super(
      'STOCK_INSUFFICIENT',
      'Adjustment would leave on-hand below reserved',
    );
  }
}

export class StockNoVarianceError extends StockError {
  constructor() {
    super(
      'STOCK_NO_VARIANCE',
      'Counted quantity matches on-hand; nothing to adjust',
    );
  }
}

export class StockIdempotencyMismatchError extends StockError {
  constructor() {
    super(
      'STOCK_IDEMPOTENCY_MISMATCH',
      'Idempotency-Key was reused with a different adjustment body',
    );
  }
}

export class StockBalanceNotFoundError extends StockError {
  constructor() {
    super('STOCK_BALANCE_NOT_FOUND', 'Stock balance not found');
  }
}

export class ProductInactiveForStockError extends StockError {
  constructor() {
    super('PRODUCT_INACTIVE', 'Cannot adjust stock for an inactive product');
  }
}

export class LocationInactiveForStockError extends StockError {
  constructor() {
    super('LOCATION_INACTIVE', 'Cannot adjust stock for an inactive location');
  }
}

export class StockMovementNotFoundError extends StockError {
  constructor() {
    super('STOCK_MOVEMENT_NOT_FOUND', 'Stock movement not found');
  }
}

export class StockAdjustmentNotReversibleError extends StockError {
  constructor() {
    super(
      'STOCK_ADJUSTMENT_NOT_REVERSIBLE',
      'Only a plain adjustment can be reversed',
    );
  }
}

export class StockAdjustmentAlreadyReversedError extends StockError {
  constructor() {
    super(
      'STOCK_ADJUSTMENT_ALREADY_REVERSED',
      'This adjustment has already been reversed',
    );
  }
}
