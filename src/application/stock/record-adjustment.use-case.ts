import { Inject, Injectable } from '@nestjs/common';
import {
  LocationNotFoundError,
  ProductNotFoundError,
} from '../../domain/master-data/master-data.errors';
import { normalizeAdjustmentReason } from '../../domain/stock/adjustment-reason';
import { matchesStoredAdjustment } from '../../domain/stock/adjustment-replay';
import { assertClientIdempotencyKey } from '../../domain/stock/idempotency-key';
import {
  requireNonNegativeDecimalString,
  requireNonZeroDecimalString,
} from '../../domain/stock/quantity';
import type { StockMovement } from '../../domain/stock/stock-movement';
import {
  InvalidStockInputError,
  LocationInactiveForStockError,
  ProductInactiveForStockError,
  StockIdempotencyMismatchError,
  StockInsufficientError,
  StockNoVarianceError,
} from '../../domain/stock/stock.errors';
import type { AuditActor } from '../audit/audit-entry';
import {
  STOCK_LEDGER_REPOSITORY,
  type RecordAdjustmentPersistInput,
  type StockLedgerRepositoryPort,
} from './ports/stock-ledger.repository.port';

export type RecordAdjustmentInput = {
  productId: string;
  locationId: string;
  quantityDelta?: string;
  countedQuantity?: string;
  reasonCode: string;
  note?: string | null;
  actor: AuditActor;
  idempotencyKey: string;
};

export type RecordAdjustmentOutput = {
  replayed: boolean;
  movement: StockMovement;
};

@Injectable()
export class RecordAdjustmentUseCase {
  constructor(
    @Inject(STOCK_LEDGER_REPOSITORY)
    private readonly ledger: StockLedgerRepositoryPort,
  ) {}

  async execute(input: RecordAdjustmentInput): Promise<RecordAdjustmentOutput> {
    const productId = requireId(input.productId, 'productId');
    const locationId = requireId(input.locationId, 'locationId');
    const idempotencyKey = assertClientIdempotencyKey(input.idempotencyKey);
    const mode = resolveMode(input);
    const { reasonCode, note } = normalizeAdjustmentReason(
      input.reasonCode,
      input.note,
    );

    const existing = await this.ledger.findMovementByIdempotency(
      input.actor.userId,
      idempotencyKey,
    );
    if (existing) {
      assertReplayMatches(existing, {
        productId,
        locationId,
        quantityDelta: mode.quantityDelta,
        countedQuantity: mode.countedQuantity,
        reasonCode,
        note,
      });
      return { replayed: true, movement: existing };
    }

    const persistInput: RecordAdjustmentPersistInput = {
      productId,
      locationId,
      reasonCode,
      note,
      actor: input.actor,
      idempotencyKey,
      ...(mode.quantityDelta !== null
        ? { quantityDelta: mode.quantityDelta }
        : { countedQuantity: mode.countedQuantity! }),
    };

    const result = await this.ledger.persistAdjustment(persistInput);

    if (!result.ok) {
      switch (result.reason) {
        case 'product_not_found':
          throw new ProductNotFoundError();
        case 'location_not_found':
          throw new LocationNotFoundError();
        case 'product_inactive':
          throw new ProductInactiveForStockError();
        case 'location_inactive':
          throw new LocationInactiveForStockError();
        case 'insufficient':
          throw new StockInsufficientError();
        case 'no_variance':
          throw new StockNoVarianceError();
        default: {
          const _exhaustive: never = result.reason;
          void _exhaustive;
          throw new Error('Unhandled stock persist reason');
        }
      }
    }

    if (result.replayed) {
      assertReplayMatches(result.movement, {
        productId,
        locationId,
        quantityDelta: mode.quantityDelta,
        countedQuantity: mode.countedQuantity,
        reasonCode,
        note,
      });
    }

    return { replayed: result.replayed, movement: result.movement };
  }
}

function resolveMode(input: RecordAdjustmentInput): {
  quantityDelta: string | null;
  countedQuantity: string | null;
} {
  const hasDelta =
    input.quantityDelta !== undefined && input.quantityDelta !== null;
  const hasCount =
    input.countedQuantity !== undefined && input.countedQuantity !== null;

  if (hasDelta === hasCount) {
    throw new InvalidStockInputError(
      'Provide exactly one of quantityDelta or countedQuantity',
    );
  }

  if (hasDelta) {
    return {
      quantityDelta: requireNonZeroDecimalString(input.quantityDelta!),
      countedQuantity: null,
    };
  }

  return {
    quantityDelta: null,
    countedQuantity: requireNonNegativeDecimalString(input.countedQuantity!),
  };
}

function assertReplayMatches(
  stored: StockMovement,
  request: {
    productId: string;
    locationId: string;
    quantityDelta: string | null;
    countedQuantity: string | null;
    reasonCode: string;
    note: string | null;
  },
): void {
  if (!matchesStoredAdjustment(stored, request)) {
    throw new StockIdempotencyMismatchError();
  }
}

function requireId(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new InvalidStockInputError(`${field} must not be blank`);
  }
  return trimmed;
}
