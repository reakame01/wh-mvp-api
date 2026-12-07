import { Inject, Injectable } from '@nestjs/common';
import {
  assertReversible,
  normalizeReversalNote,
} from '../../domain/stock/adjustment-reversal';
import type { StockMovement } from '../../domain/stock/stock-movement';
import {
  LocationInactiveForStockError,
  ProductInactiveForStockError,
  StockAdjustmentAlreadyReversedError,
  StockInsufficientError,
  StockMovementNotFoundError,
} from '../../domain/stock/stock.errors';
import type { AuditActor } from '../audit/audit-entry';
import {
  STOCK_REVERSAL_REPOSITORY,
  type PersistReversalReason,
  type StockReversalRepositoryPort,
} from './ports/stock-reversal.repository.port';

export type ReverseAdjustmentInput = {
  movementId: string;
  note?: string | null;
  actor: AuditActor;
};

@Injectable()
export class ReverseAdjustmentUseCase {
  constructor(
    @Inject(STOCK_REVERSAL_REPOSITORY)
    private readonly reversals: StockReversalRepositoryPort,
  ) {}

  async execute(input: ReverseAdjustmentInput): Promise<StockMovement> {
    const note = normalizeReversalNote(input.note);
    const movement = await this.reversals.findMovementById(input.movementId);
    if (!movement) {
      throw new StockMovementNotFoundError();
    }
    assertReversible(movement);

    const result = await this.reversals.persistReversal({
      target: {
        id: movement.id,
        productId: movement.productId,
        locationId: movement.locationId,
        quantityDelta: movement.quantityDelta,
        reasonCode: movement.reasonCode ?? null,
      },
      note,
      actor: input.actor,
    });

    if (!result.ok) {
      throw rejectionError(result.reason);
    }
    return result.movement;
  }
}

function rejectionError(reason: PersistReversalReason): Error {
  switch (reason) {
    case 'already_reversed':
      return new StockAdjustmentAlreadyReversedError();
    case 'product_inactive':
      return new ProductInactiveForStockError();
    case 'location_inactive':
      return new LocationInactiveForStockError();
    case 'insufficient':
      return new StockInsufficientError();
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}
