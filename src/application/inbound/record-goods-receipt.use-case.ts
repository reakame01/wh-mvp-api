import { Inject, Injectable } from '@nestjs/common';
import type { AuditActor } from '../audit/audit-entry';
import {
  LocationNotFoundError,
  ProductNotFoundError,
} from '../../domain/master-data/master-data.errors';
import {
  InboundConcurrencyConflictError,
  InboundInvalidInputError,
  InboundInvalidTransitionError,
  InboundOverReceiptError,
  LocationInactiveForReceiptError,
  ProductInactiveForReceiptError,
  PurchaseOrderNotFoundError,
  PurchaseOrderLineNotFoundError,
} from '../../domain/inbound/inbound.errors';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../../domain/stock/quantity';
import {
  GOODS_RECEIPT_REPOSITORY,
  type GoodsReceipt,
  type GoodsReceiptRepositoryPort,
  type RecordGoodsReceiptFailure,
  type RecordGoodsReceiptLineInput,
} from './ports/goods-receipt.repository.port';

export type RecordGoodsReceiptCommand = {
  purchaseOrderId: string;
  lines: RecordGoodsReceiptLineInput[];
  actor: AuditActor;
  idempotencyKey: string;
};

export type RecordGoodsReceiptOutput = {
  replayed: boolean;
  receipt: GoodsReceipt;
};

const IDEMPOTENCY_KEY_MAX = 128;

@Injectable()
export class RecordGoodsReceiptUseCase {
  constructor(
    @Inject(GOODS_RECEIPT_REPOSITORY)
    private readonly receipts: GoodsReceiptRepositoryPort,
  ) {}

  async execute(
    input: RecordGoodsReceiptCommand,
  ): Promise<RecordGoodsReceiptOutput> {
    const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
    const purchaseOrderId = requireId(input.purchaseOrderId, 'purchaseOrderId');
    const lines = requireLines(input.lines);

    const existing = await this.receipts.findByIdempotency(
      input.actor.userId,
      idempotencyKey,
    );
    if (existing) {
      return { replayed: true, receipt: existing };
    }

    const result = await this.receipts.record({
      purchaseOrderId,
      actor: input.actor,
      idempotencyKey,
      lines,
    });
    if (!result.ok) {
      throw failureFor(result.reason);
    }
    return { replayed: result.replayed, receipt: result.receipt };
  }
}

function failureFor(reason: RecordGoodsReceiptFailure): Error {
  switch (reason) {
    case 'purchase_order_not_found':
      return new PurchaseOrderNotFoundError();
    case 'invalid_transition':
      return new InboundInvalidTransitionError(
        'Purchase order cannot be received',
      );
    case 'line_not_found':
      return new PurchaseOrderLineNotFoundError();
    case 'over_receipt':
      return new InboundOverReceiptError();
    case 'location_not_found':
      return new LocationNotFoundError();
    case 'location_inactive':
      return new LocationInactiveForReceiptError();
    case 'product_not_found':
      return new ProductNotFoundError();
    case 'product_inactive':
      return new ProductInactiveForReceiptError();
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
  lines: RecordGoodsReceiptLineInput[],
): RecordGoodsReceiptLineInput[] {
  if (!lines || lines.length === 0) {
    throw new InboundInvalidInputError('lines must not be empty');
  }
  const seen = new Set<string>();
  return lines.map((line) => {
    const purchaseOrderLineId = requireId(
      line.purchaseOrderLineId,
      'purchaseOrderLineId',
    );
    if (seen.has(purchaseOrderLineId)) {
      throw new InboundInvalidInputError(
        'purchaseOrderLineId must be unique on a goods receipt',
      );
    }
    seen.add(purchaseOrderLineId);
    return {
      purchaseOrderLineId,
      locationId: requireId(line.locationId, 'locationId'),
      quantityReceived: requirePositiveQty(line.quantityReceived),
    };
  });
}

function requirePositiveQty(raw: string): string {
  let scaled: bigint;
  try {
    scaled = parseDecimalStringToScaled(raw);
  } catch {
    throw new InboundInvalidInputError(
      'quantityReceived must be a decimal string',
    );
  }
  if (scaled <= 0n) {
    throw new InboundInvalidInputError(
      'quantityReceived must be greater than zero',
    );
  }
  return formatScaledToDecimalString(scaled);
}
