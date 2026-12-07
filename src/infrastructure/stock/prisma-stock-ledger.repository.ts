import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type StockBalance as PrismaStockBalance,
  type StockMovement as PrismaStockMovement,
} from '@prisma/client';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import { adjustmentSnapshot } from '../../application/audit/document-snapshots';
import { buildStockEffects } from '../../application/audit/stock-effects';
import {
  RecordAdjustmentPersistInput,
  RecordAdjustmentPersistResult,
  StockBalanceListQuery,
  StockLedgerRepositoryPort,
  StockMovementListQuery,
} from '../../application/stock/ports/stock-ledger.repository.port';
import {
  PersistReversalInput,
  PersistReversalResult,
  StockReversalRepositoryPort,
} from '../../application/stock/ports/stock-reversal.repository.port';
import { reversalDelta } from '../../domain/stock/adjustment-reversal';
import { reversalIdempotencyKey } from '../../domain/stock/idempotency-key';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../../domain/stock/quantity';
import type { StockBalance } from '../../domain/stock/stock-balance';
import type { StockMovement } from '../../domain/stock/stock-movement';
import { readBalances } from '../audit/read-balances';
import { writeAudit } from '../audit/write-audit';
import {
  lockLocationsForShare,
  lockProductsForShare,
} from '../prisma/master-row-locks';
import { PrismaService } from '../prisma/prisma.service';
import { parseBalanceSort, parseMovementSort } from './stock-sort';

/** Reads the reversal id through the unique self relation. Not stored on the row. */
const MOVEMENT_WITH_REVERSAL = {
  reversedBy: { select: { id: true } },
} satisfies Prisma.StockMovementInclude;

type MovementRow = PrismaStockMovement & {
  reversedBy?: { id: string } | null;
};

type AdjustmentRejectReason =
  'insufficient' | 'no_variance' | 'product_inactive' | 'location_inactive';

/** Thrown inside a txn so Prisma rolls back (including a just-inserted zero balance). */
class AdjustmentRejectedTxnError extends Error {
  constructor(readonly reason: AdjustmentRejectReason) {
    super(reason);
    this.name = 'AdjustmentRejectedTxnError';
  }
}

type ReversalRejectReason =
  | 'already_reversed'
  | 'product_inactive'
  | 'location_inactive'
  | 'insufficient';

/** Thrown inside a txn so a rejected reversal rolls back. */
class ReversalRejectedTxnError extends Error {
  constructor(readonly reason: ReversalRejectReason) {
    super(reason);
    this.name = 'ReversalRejectedTxnError';
  }
}

function findStoredByIdempotency(
  db: PrismaService | Prisma.TransactionClient,
  createdByUserId: string,
  idempotencyKey: string,
) {
  return db.stockMovement.findUnique({
    where: {
      createdByUserId_idempotencyKey: { createdByUserId, idempotencyKey },
    },
    include: MOVEMENT_WITH_REVERSAL,
  });
}

function mapMovement(row: MovementRow): StockMovement {
  return {
    id: row.id,
    productId: row.productId,
    locationId: row.locationId,
    type: row.type,
    quantityDelta: row.quantityDelta.toFixed(4),
    reasonCode: row.reasonCode,
    note: row.note,
    goodsReceiptLineId: row.goodsReceiptLineId,
    stockAllocationId: row.stockAllocationId,
    stockTransferLineId: row.stockTransferLineId,
    countedQuantity: row.countedQuantity?.toFixed(4) ?? null,
    reversesMovementId: row.reversesMovementId,
    reversedByMovementId: row.reversedBy?.id ?? null,
    createdByUserId: row.createdByUserId,
    idempotencyKey: row.idempotencyKey,
    createdAt: row.createdAt,
  };
}

function mapBalance(row: PrismaStockBalance): StockBalance {
  return {
    productId: row.productId,
    locationId: row.locationId,
    onHand: row.onHand.toFixed(4),
    reserved: row.reserved.toFixed(4),
    updatedAt: row.updatedAt,
  };
}

function balanceOrderSql(sort: string | undefined): Prisma.Sql {
  const [field, dirRaw] = (sort ?? 'updatedAt:desc').split(':');
  const dir = dirRaw === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  if (field === 'onHand') {
    return Prisma.sql`sb.on_hand ${dir}, sb.product_id ASC, sb.location_id ASC`;
  }
  return Prisma.sql`sb.updated_at ${dir}, sb.product_id ASC, sb.location_id ASC`;
}

@Injectable()
export class PrismaStockLedgerRepository
  implements StockLedgerRepositoryPort, StockReversalRepositoryPort
{
  constructor(private readonly prisma: PrismaService) {}

  async findMovementByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<StockMovement | null> {
    const row = await findStoredByIdempotency(
      this.prisma,
      createdByUserId,
      idempotencyKey,
    );
    return row ? mapMovement(row) : null;
  }

  async persistAdjustment(
    input: RecordAdjustmentPersistInput,
  ): Promise<RecordAdjustmentPersistResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const products = await lockProductsForShare(tx, [input.productId]);
        const product = products[0];
        if (!product) {
          return { ok: false, reason: 'product_not_found' };
        }

        const locations = await lockLocationsForShare(tx, [input.locationId]);
        const location = locations[0];
        if (!location) {
          return { ok: false, reason: 'location_not_found' };
        }

        await tx.$executeRaw`
          INSERT INTO stock_balances (product_id, location_id, on_hand, reserved, updated_at)
          VALUES (${input.productId}, ${input.locationId}, 0, 0, NOW())
          ON CONFLICT (product_id, location_id) DO NOTHING
        `;

        const locked = await tx.$queryRaw<
          Array<{ on_hand: Prisma.Decimal; reserved: Prisma.Decimal }>
        >`
          SELECT on_hand, reserved
          FROM stock_balances
          WHERE product_id = ${input.productId}
            AND location_id = ${input.locationId}
          FOR UPDATE
        `;
        const balance = locked[0];
        if (!balance) {
          throw new AdjustmentRejectedTxnError('insufficient');
        }

        const stored = await findStoredByIdempotency(
          tx,
          input.actor.userId,
          input.idempotencyKey,
        );
        if (stored) {
          return { ok: true, replayed: true, movement: mapMovement(stored) };
        }

        const onHandScaled = parseDecimalStringToScaled(
          balance.on_hand.toFixed(4),
        );
        // Count delta is computed from the locked on_hand so it cannot race
        // another writer on this bin.
        const deltaScaled =
          input.countedQuantity !== undefined
            ? parseDecimalStringToScaled(input.countedQuantity) - onHandScaled
            : parseDecimalStringToScaled(input.quantityDelta!);
        if (deltaScaled === 0n) {
          throw new AdjustmentRejectedTxnError('no_variance');
        }
        // Write-off of closed stock is allowed; adding stock is not.
        if (deltaScaled > 0n && !product.isActive) {
          throw new AdjustmentRejectedTxnError('product_inactive');
        }
        if (deltaScaled > 0n && !location.isActive) {
          throw new AdjustmentRejectedTxnError('location_inactive');
        }

        const nextOnHandScaled = onHandScaled + deltaScaled;
        const reservedScaled = parseDecimalStringToScaled(
          balance.reserved.toFixed(4),
        );
        if (nextOnHandScaled < reservedScaled) {
          throw new AdjustmentRejectedTxnError('insufficient');
        }
        const nextOnHand = formatScaledToDecimalString(nextOnHandScaled);
        const quantityDelta = formatScaledToDecimalString(deltaScaled);
        const bin = {
          productId: input.productId,
          locationId: input.locationId,
        };
        const before = await readBalances(tx, [bin]);

        const created = await tx.stockMovement.create({
          data: {
            productId: input.productId,
            locationId: input.locationId,
            type: 'ADJUSTMENT',
            quantityDelta: new Prisma.Decimal(quantityDelta),
            countedQuantity:
              input.countedQuantity !== undefined
                ? new Prisma.Decimal(input.countedQuantity)
                : null,
            reasonCode: input.reasonCode,
            note: input.note,
            createdByUserId: input.actor.userId,
            idempotencyKey: input.idempotencyKey,
          },
        });

        await tx.stockBalance.update({
          where: {
            productId_locationId: {
              productId: input.productId,
              locationId: input.locationId,
            },
          },
          data: {
            onHand: new Prisma.Decimal(nextOnHand),
          },
        });

        const movement = mapMovement(created);
        const snapshot = adjustmentSnapshot(movement);
        await writeAudit(tx, {
          actor: input.actor,
          ...AUDITED_WRITES['stock.adjust'],
          entityId: movement.id,
          before: snapshot.before,
          after: snapshot.after,
          metadata: buildStockEffects(before, await readBalances(tx, [bin]), [
            movement.id,
          ]),
        });

        return { ok: true, replayed: false, movement };
      });
    } catch (error) {
      if (error instanceof AdjustmentRejectedTxnError) {
        return { ok: false, reason: error.reason };
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.findMovementByIdempotency(
          input.actor.userId,
          input.idempotencyKey,
        );
        if (existing) {
          return { ok: true, replayed: true, movement: existing };
        }
      }
      throw error;
    }
  }

  async findMovementById(id: string): Promise<StockMovement | null> {
    const row = await this.prisma.stockMovement.findUnique({
      where: { id },
      include: MOVEMENT_WITH_REVERSAL,
    });
    return row ? mapMovement(row) : null;
  }

  async persistReversal(
    input: PersistReversalInput,
  ): Promise<PersistReversalResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const products = await lockProductsForShare(tx, [
          input.target.productId,
        ]);
        const product = products[0];
        if (!product) {
          throw new Error('Product row missing for reversal');
        }

        const locations = await lockLocationsForShare(tx, [
          input.target.locationId,
        ]);
        const location = locations[0];
        if (!location) {
          throw new Error('Location row missing for reversal');
        }

        const locked = await tx.$queryRaw<
          Array<{ on_hand: Prisma.Decimal; reserved: Prisma.Decimal }>
        >`
          SELECT on_hand, reserved
          FROM stock_balances
          WHERE product_id = ${input.target.productId}
            AND location_id = ${input.target.locationId}
          FOR UPDATE
        `;
        const balance = locked[0];
        if (!balance) {
          throw new Error('Stock balance row missing for reversal');
        }

        const existing = await tx.stockMovement.findFirst({
          where: { reversesMovementId: input.target.id },
          select: { id: true },
        });
        if (existing) {
          throw new ReversalRejectedTxnError('already_reversed');
        }

        const quantityDelta = reversalDelta(input.target.quantityDelta);
        const deltaScaled = parseDecimalStringToScaled(quantityDelta);
        if (deltaScaled > 0n && !product.isActive) {
          throw new ReversalRejectedTxnError('product_inactive');
        }
        if (deltaScaled > 0n && !location.isActive) {
          throw new ReversalRejectedTxnError('location_inactive');
        }

        const onHandScaled = parseDecimalStringToScaled(
          balance.on_hand.toFixed(4),
        );
        const reservedScaled = parseDecimalStringToScaled(
          balance.reserved.toFixed(4),
        );
        const nextOnHandScaled = onHandScaled + deltaScaled;
        if (nextOnHandScaled < reservedScaled) {
          throw new ReversalRejectedTxnError('insufficient');
        }

        const bin = {
          productId: input.target.productId,
          locationId: input.target.locationId,
        };
        const before = await readBalances(tx, [bin]);
        const created = await tx.stockMovement.create({
          data: {
            productId: input.target.productId,
            locationId: input.target.locationId,
            type: 'ADJUSTMENT',
            quantityDelta: new Prisma.Decimal(quantityDelta),
            countedQuantity: null,
            reasonCode: input.target.reasonCode,
            note: input.note,
            reversesMovementId: input.target.id,
            createdByUserId: input.actor.userId,
            idempotencyKey: reversalIdempotencyKey(input.target.id),
          },
        });
        await tx.stockBalance.update({
          where: {
            productId_locationId: {
              productId: input.target.productId,
              locationId: input.target.locationId,
            },
          },
          data: {
            onHand: new Prisma.Decimal(
              formatScaledToDecimalString(nextOnHandScaled),
            ),
          },
        });

        const movement = mapMovement(created);
        const snapshot = adjustmentSnapshot(movement);
        await writeAudit(tx, {
          actor: input.actor,
          ...AUDITED_WRITES['stock.reverse'],
          entityId: movement.id,
          before: snapshot.before,
          after: snapshot.after,
          metadata: buildStockEffects(before, await readBalances(tx, [bin]), [
            movement.id,
          ]),
        });

        return { ok: true, movement };
      });
    } catch (error) {
      if (error instanceof ReversalRejectedTxnError) {
        return { ok: false, reason: error.reason };
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { ok: false, reason: 'already_reversed' };
      }
      throw error;
    }
  }

  async findBalance(
    productId: string,
    locationId: string,
  ): Promise<StockBalance | null> {
    const row = await this.prisma.stockBalance.findUnique({
      where: { productId_locationId: { productId, locationId } },
    });
    return row ? mapBalance(row) : null;
  }

  async listBalances(
    query: StockBalanceListQuery,
  ): Promise<{ items: StockBalance[]; total: number }> {
    if (query.lowStock) {
      return this.listBalancesWithLowStock(query);
    }

    const where: Prisma.StockBalanceWhereInput = {};
    if (query.productId) {
      where.productId = query.productId;
    }
    if (query.locationId) {
      where.locationId = query.locationId;
    }
    if (query.warehouseId) {
      where.location = { warehouseId: query.warehouseId };
    }

    const orderBy = parseBalanceSort(query.sort);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.stockBalance.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.stockBalance.count({ where }),
    ]);
    return { items: rows.map(mapBalance), total };
  }

  async listMovements(
    query: StockMovementListQuery,
  ): Promise<{ items: StockMovement[]; total: number }> {
    const where: Prisma.StockMovementWhereInput = {};
    if (query.productId) {
      where.productId = query.productId;
    }
    if (query.locationId) {
      where.locationId = query.locationId;
    }
    if (query.warehouseId) {
      where.location = { warehouseId: query.warehouseId };
    }
    if (query.type) {
      where.type = query.type;
    }
    if (query.reasonCode) {
      where.reasonCode = query.reasonCode;
    }
    if (query.createdFrom || query.createdTo) {
      where.createdAt = {};
      if (query.createdFrom) {
        where.createdAt.gte = query.createdFrom;
      }
      if (query.createdTo) {
        where.createdAt.lte = query.createdTo;
      }
    }

    const orderBy = parseMovementSort(query.sort);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.stockMovement.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: MOVEMENT_WITH_REVERSAL,
      }),
      this.prisma.stockMovement.count({ where }),
    ]);
    return { items: rows.map(mapMovement), total };
  }

  private async listBalancesWithLowStock(
    query: StockBalanceListQuery,
  ): Promise<{ items: StockBalance[]; total: number }> {
    const filters: Prisma.Sql[] = [Prisma.sql`sb.on_hand <= p.reorder_point`];
    if (query.productId) {
      filters.push(Prisma.sql`sb.product_id = ${query.productId}`);
    }
    if (query.locationId) {
      filters.push(Prisma.sql`sb.location_id = ${query.locationId}`);
    }
    if (query.warehouseId) {
      filters.push(Prisma.sql`l.warehouse_id = ${query.warehouseId}`);
    }
    const whereSql = Prisma.join(filters, ' AND ');
    const orderSql = balanceOrderSql(query.sort);
    const skip = (query.page - 1) * query.pageSize;

    const [rows, countRows] = await this.prisma.$transaction([
      this.prisma.$queryRaw<
        Array<{
          product_id: string;
          location_id: string;
          on_hand: Prisma.Decimal;
          reserved: Prisma.Decimal;
          updated_at: Date;
        }>
      >`
        SELECT sb.product_id, sb.location_id, sb.on_hand, sb.reserved, sb.updated_at
        FROM stock_balances sb
        INNER JOIN products p ON p.id = sb.product_id
        INNER JOIN locations l ON l.id = sb.location_id
        WHERE ${whereSql}
        ORDER BY ${orderSql}
        LIMIT ${query.pageSize} OFFSET ${skip}
      `,
      this.prisma.$queryRaw<Array<{ total: bigint }>>`
        SELECT COUNT(*)::bigint AS total
        FROM stock_balances sb
        INNER JOIN products p ON p.id = sb.product_id
        INNER JOIN locations l ON l.id = sb.location_id
        WHERE ${whereSql}
      `,
    ]);

    return {
      items: rows.map((row) =>
        mapBalance({
          productId: row.product_id,
          locationId: row.location_id,
          onHand: row.on_hand,
          reserved: row.reserved,
          updatedAt: row.updated_at,
        }),
      ),
      total: Number(countRows[0]?.total ?? 0n),
    };
  }
}
