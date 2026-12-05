import { Inject, Injectable } from '@nestjs/common';
import {
  LocationNotFoundError,
  ProductNotFoundError,
  WarehouseNotFoundError,
} from '../../domain/master-data/master-data.errors';
import type { AuditActor } from '../audit/audit-entry';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import {
  LocationInactiveError,
  ProductInactiveError,
  TransferConcurrencyConflictError,
  TransferInvalidInputError,
  WarehouseInactiveError,
} from '../../domain/transfer/transfer.errors';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../../domain/stock/quantity';
import {
  STOCK_TRANSFER_REPOSITORY,
  type CreateTransferFailure,
  type CreateTransferLineInput,
  type StockTransferRepositoryPort,
} from './ports/stock-transfer.repository.port';

export type CreateTransferLineCommand = {
  productId: string;
  fromLocationId: string;
  toLocationId: string;
  quantity: string;
};

export type CreateTransferInput = {
  fromWarehouseId: string;
  toWarehouseId: string;
  note?: string | null;
  lines: CreateTransferLineCommand[];
  actor: AuditActor;
  idempotencyKey: string;
};

export type CreateTransferOutput = {
  replayed: boolean;
  transfer: StockTransfer;
};

const IDEMPOTENCY_KEY_MAX = 128;
const NOTE_MAX = 500;

@Injectable()
export class CreateTransferUseCase {
  constructor(
    @Inject(STOCK_TRANSFER_REPOSITORY)
    private readonly transfers: StockTransferRepositoryPort,
  ) {}

  async execute(input: CreateTransferInput): Promise<CreateTransferOutput> {
    const idempotencyKey = requireIdempotencyKey(input.idempotencyKey);
    const fromWarehouseId = requireId(input.fromWarehouseId, 'fromWarehouseId');
    const toWarehouseId = requireId(input.toWarehouseId, 'toWarehouseId');
    const note = parseNote(input.note);
    const lines = requireLines(input.lines);

    const existing = await this.transfers.findByIdempotency(
      input.actor.userId,
      idempotencyKey,
    );
    if (existing) {
      return { replayed: true, transfer: existing };
    }

    const result = await this.transfers.create({
      fromWarehouseId,
      toWarehouseId,
      note,
      actor: input.actor,
      idempotencyKey,
      lines,
    });
    if (!result.ok) {
      throw failureFor(result.reason, result.detail);
    }
    return { replayed: result.replayed, transfer: result.transfer };
  }
}

function failureFor(reason: CreateTransferFailure, detail?: string): Error {
  switch (reason) {
    case 'warehouse_not_found':
      return new WarehouseNotFoundError();
    case 'warehouse_inactive':
      return new WarehouseInactiveError();
    case 'product_not_found':
      return new ProductNotFoundError();
    case 'product_inactive':
      return new ProductInactiveError();
    case 'location_not_found':
      return new LocationNotFoundError();
    case 'location_inactive':
      return new LocationInactiveError();
    case 'location_wrong_warehouse':
      return new TransferInvalidInputError(
        detail ?? 'A bin does not belong to its warehouse',
      );
    case 'idempotency_lost':
      return new TransferConcurrencyConflictError();
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

function requireId(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new TransferInvalidInputError(`${field} must not be blank`);
  }
  return trimmed;
}

function requireIdempotencyKey(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new TransferInvalidInputError('Idempotency-Key must not be blank');
  }
  if (trimmed.length > IDEMPOTENCY_KEY_MAX) {
    throw new TransferInvalidInputError(
      `Idempotency-Key must be at most ${IDEMPOTENCY_KEY_MAX} characters`,
    );
  }
  return trimmed;
}

function parseNote(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length > NOTE_MAX) {
    throw new TransferInvalidInputError(
      `note must be at most ${NOTE_MAX} characters`,
    );
  }
  return trimmed;
}

function requireLines(
  lines: CreateTransferLineCommand[],
): CreateTransferLineInput[] {
  if (!lines || lines.length === 0) {
    throw new TransferInvalidInputError('lines must not be empty');
  }
  const seen = new Set<string>();
  return lines.map((line) => {
    const productId = requireId(line.productId, 'productId');
    const fromLocationId = requireId(line.fromLocationId, 'fromLocationId');
    const toLocationId = requireId(line.toLocationId, 'toLocationId');
    if (fromLocationId === toLocationId) {
      throw new TransferInvalidInputError(
        'fromLocationId and toLocationId must be different',
      );
    }
    const key = `${productId}\0${fromLocationId}`;
    if (seen.has(key)) {
      throw new TransferInvalidInputError(
        'productId and fromLocationId must be unique on a transfer',
      );
    }
    seen.add(key);
    return {
      productId,
      fromLocationId,
      toLocationId,
      quantity: requirePositiveQty(line.quantity),
    };
  });
}

function requirePositiveQty(raw: string): string {
  let scaled: bigint;
  try {
    scaled = parseDecimalStringToScaled(raw);
  } catch {
    throw new TransferInvalidInputError('quantity must be a decimal string');
  }
  if (scaled <= 0n) {
    throw new TransferInvalidInputError('quantity must be greater than zero');
  }
  return formatScaledToDecimalString(scaled);
}
