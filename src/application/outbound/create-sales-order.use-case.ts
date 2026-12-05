import { Inject, Injectable } from '@nestjs/common';
import {
  CustomerNotFoundError,
  ProductNotFoundError,
  WarehouseNotFoundError,
} from '../../domain/master-data/master-data.errors';
import {
  CustomerInactiveError,
  OutboundConcurrencyConflictError,
  OutboundInvalidInputError,
  ProductInactiveError,
  WarehouseInactiveError,
} from '../../domain/outbound/outbound.errors';
import type { AuditActor } from '../audit/audit-entry';
import type { SalesOrder } from '../../domain/outbound/sales-order';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../../domain/stock/quantity';
import {
  SALES_ORDER_REPOSITORY,
  type CreateSalesOrderFailure,
  type SalesOrderRepositoryPort,
} from './ports/sales-order.repository.port';

export type CreateSalesOrderLineInput = {
  productId: string;
  orderedQty: string;
};

export type CreateSalesOrderInput = {
  customerId: string;
  warehouseId: string;
  requestedShipAt?: string | null;
  lines: CreateSalesOrderLineInput[];
  actor: AuditActor;
  idempotencyKey: string;
};

export type CreateSalesOrderOutput = {
  replayed: boolean;
  order: SalesOrder;
};

const IDEMPOTENCY_KEY_MAX = 128;

@Injectable()
export class CreateSalesOrderUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderRepositoryPort,
  ) {}

  async execute(input: CreateSalesOrderInput): Promise<CreateSalesOrderOutput> {
    const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
    const customerId = requireId(input.customerId, 'customerId');
    const warehouseId = requireId(input.warehouseId, 'warehouseId');
    const lines = requireLines(input.lines);
    const requestedShipAt = parseRequestedShipAt(input.requestedShipAt);

    const existing = await this.orders.findByIdempotency(
      input.actor.userId,
      idempotencyKey,
    );
    if (existing) {
      return { replayed: true, order: existing };
    }

    const result = await this.orders.create({
      customerId,
      warehouseId,
      requestedShipAt,
      actor: input.actor,
      idempotencyKey,
      lines,
    });
    if (!result.ok) {
      throw failureFor(result.reason);
    }
    return { replayed: result.replayed, order: result.order };
  }
}

function failureFor(reason: CreateSalesOrderFailure): Error {
  switch (reason) {
    case 'customer_not_found':
      return new CustomerNotFoundError();
    case 'customer_inactive':
      return new CustomerInactiveError();
    case 'warehouse_not_found':
      return new WarehouseNotFoundError();
    case 'warehouse_inactive':
      return new WarehouseInactiveError();
    case 'product_not_found':
      return new ProductNotFoundError();
    case 'product_inactive':
      return new ProductInactiveError();
    case 'idempotency_lost':
      return new OutboundConcurrencyConflictError();
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

function requireId(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new OutboundInvalidInputError(`${field} must not be blank`);
  }
  return trimmed;
}

function requireIdempotencyKey(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new OutboundInvalidInputError('Idempotency-Key must not be blank');
  }
  if (trimmed.length > IDEMPOTENCY_KEY_MAX) {
    throw new OutboundInvalidInputError(
      `Idempotency-Key must be at most ${IDEMPOTENCY_KEY_MAX} characters`,
    );
  }
  return trimmed;
}

function requireLines(
  lines: CreateSalesOrderLineInput[],
): CreateSalesOrderLineInput[] {
  if (!lines || lines.length === 0) {
    throw new OutboundInvalidInputError('lines must not be empty');
  }
  const seen = new Set<string>();
  return lines.map((line) => {
    const productId = requireId(line.productId, 'productId');
    if (seen.has(productId)) {
      throw new OutboundInvalidInputError(
        'productId must be unique on a sales order',
      );
    }
    seen.add(productId);
    return { productId, orderedQty: requirePositiveQty(line.orderedQty) };
  });
}

function requirePositiveQty(raw: string): string {
  let scaled: bigint;
  try {
    scaled = parseDecimalStringToScaled(raw);
  } catch {
    throw new OutboundInvalidInputError('orderedQty must be a decimal string');
  }
  if (scaled <= 0n) {
    throw new OutboundInvalidInputError('orderedQty must be greater than zero');
  }
  return formatScaledToDecimalString(scaled);
}

function parseRequestedShipAt(value: string | null | undefined): Date | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new OutboundInvalidInputError(
      'requestedShipAt must be a valid timestamp',
    );
  }
  return parsed;
}
