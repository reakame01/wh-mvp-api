import { Inject, Injectable } from '@nestjs/common';
import {
  ProductNotFoundError,
  SupplierNotFoundError,
} from '../../domain/master-data/master-data.errors';
import {
  InboundConcurrencyConflictError,
  InboundInvalidInputError,
  ProductInactiveForInboundError,
  SupplierInactiveError,
} from '../../domain/inbound/inbound.errors';
import type { AuditActor } from '../audit/audit-entry';
import type { PurchaseOrder } from '../../domain/inbound/purchase-order';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../../domain/stock/quantity';
import {
  PURCHASE_ORDER_REPOSITORY,
  type CreatePurchaseOrderFailure,
  type PurchaseOrderRepositoryPort,
} from './ports/purchase-order.repository.port';

export type CreatePurchaseOrderLineInput = {
  productId: string;
  orderedQty: string;
};

export type CreatePurchaseOrderInput = {
  supplierId: string;
  expectedAt?: string | null;
  lines: CreatePurchaseOrderLineInput[];
  actor: AuditActor;
  idempotencyKey: string;
};

export type CreatePurchaseOrderOutput = {
  replayed: boolean;
  order: PurchaseOrder;
};

const IDEMPOTENCY_KEY_MAX = 128;

@Injectable()
export class CreatePurchaseOrderUseCase {
  constructor(
    @Inject(PURCHASE_ORDER_REPOSITORY)
    private readonly orders: PurchaseOrderRepositoryPort,
  ) {}

  async execute(
    input: CreatePurchaseOrderInput,
  ): Promise<CreatePurchaseOrderOutput> {
    const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
    const supplierId = requireId(input.supplierId, 'supplierId');
    const lines = requireLines(input.lines);
    const expectedAt = parseExpectedAt(input.expectedAt);

    const existing = await this.orders.findByIdempotency(
      input.actor.userId,
      idempotencyKey,
    );
    if (existing) {
      return { replayed: true, order: existing };
    }

    const result = await this.orders.create({
      supplierId,
      expectedAt,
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

function failureFor(reason: CreatePurchaseOrderFailure): Error {
  switch (reason) {
    case 'supplier_not_found':
      return new SupplierNotFoundError();
    case 'supplier_inactive':
      return new SupplierInactiveError();
    case 'product_not_found':
      return new ProductNotFoundError();
    case 'product_inactive':
      return new ProductInactiveForInboundError();
    case 'idempotency_lost':
      return new InboundConcurrencyConflictError();
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

function requireId(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new InboundInvalidInputError(`${field} must not be blank`);
  }
  return trimmed;
}

function requireIdempotencyKey(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new InboundInvalidInputError('Idempotency-Key must not be blank');
  }
  if (trimmed.length > IDEMPOTENCY_KEY_MAX) {
    throw new InboundInvalidInputError(
      `Idempotency-Key must be at most ${IDEMPOTENCY_KEY_MAX} characters`,
    );
  }
  return trimmed;
}

function requireLines(
  lines: CreatePurchaseOrderLineInput[],
): CreatePurchaseOrderLineInput[] {
  if (!lines || lines.length === 0) {
    throw new InboundInvalidInputError('lines must not be empty');
  }
  const seen = new Set<string>();
  return lines.map((line) => {
    const productId = requireId(line.productId, 'productId');
    if (seen.has(productId)) {
      throw new InboundInvalidInputError(
        'productId must be unique on a purchase order',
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
    throw new InboundInvalidInputError('orderedQty must be a decimal string');
  }
  if (scaled <= 0n) {
    throw new InboundInvalidInputError('orderedQty must be greater than zero');
  }
  return formatScaledToDecimalString(scaled);
}

function parseExpectedAt(value: string | null | undefined): Date | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new InboundInvalidInputError('expectedAt must be a valid timestamp');
  }
  return parsed;
}
