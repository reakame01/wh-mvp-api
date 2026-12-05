import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type StockTransfer as PrismaStockTransfer,
  type StockTransferLine as PrismaStockTransferLine,
} from '@prisma/client';
import type { AuditActor } from '../../application/audit/audit-entry';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import {
  stockTransferCancelledSnapshot,
  stockTransferCreatedSnapshot,
  stockTransferDispatchedSnapshot,
  stockTransferReceivedSnapshot,
} from '../../application/audit/document-snapshots';
import { buildStockEffects } from '../../application/audit/stock-effects';
import {
  CreateTransferPersistInput,
  CreateTransferPersistResult,
  DispatchTransferResult,
  StockTransferListQuery,
  StockTransferFulfilmentPort,
  StockTransferQueryPort,
  StockTransferRepositoryPort,
  StockTransferTransitionPort,
} from '../../application/transfer/ports/stock-transfer.repository.port';
import { availableQuantity } from '../../domain/stock/stock-balance';
import { parseDecimalStringToScaled } from '../../domain/stock/quantity';
import { TransferConcurrencyConflictError } from '../../domain/transfer/transfer.errors';
import type {
  StockTransfer,
  StockTransferHeader,
  StockTransferLine,
} from '../../domain/transfer/stock-transfer';
import { readBalances } from '../audit/read-balances';
import { writeAudit } from '../audit/write-audit';
import {
  lockLocationsForShare,
  lockProductsForShare,
} from '../prisma/master-row-locks';
import { PrismaService } from '../prisma/prisma.service';
import { parseSort } from '../master-data/sort';

const STOCK_TRANSFER_SEQUENCE_KEY = 'stock_transfer_seq';
const STOCK_TRANSFER_NUMBER_WIDTH = 6;
const CREATE_ATTEMPTS = 3;
const STOCK_TRANSFER_SORT_FIELDS = ['createdAt', 'number', 'status'] as const;

const transferInclude = {
  lines: {
    orderBy: { lineNumber: 'asc' as const },
    include: {
      product: true,
      fromLocation: true,
      toLocation: true,
    },
  },
} satisfies Prisma.StockTransferInclude;

type TransferLineRow = PrismaStockTransferLine & {
  product: { sku: string };
  fromLocation: { code: string };
  toLocation: { code: string };
};

type TransferWithLines = PrismaStockTransfer & {
  lines: TransferLineRow[];
};

@Injectable()
export class PrismaStockTransferRepository
  implements
    StockTransferRepositoryPort,
    StockTransferTransitionPort,
    StockTransferQueryPort,
    StockTransferFulfilmentPort
{
  constructor(private readonly prisma: PrismaService) {}

  async findByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<StockTransfer | null> {
    const row = await this.prisma.stockTransfer.findUnique({
      where: {
        createdByUserId_idempotencyKey: { createdByUserId, idempotencyKey },
      },
      include: transferInclude,
    });
    return row ? mapTransfer(row) : null;
  }

  async create(
    input: CreateTransferPersistInput,
  ): Promise<CreateTransferPersistResult> {
    for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.$transaction((tx) =>
          this.insertTransfer(tx, input),
        );
      } catch (error) {
        if (isIdempotencyConflict(error)) {
          const existing = await this.findByIdempotency(
            input.actor.userId,
            input.idempotencyKey,
          );
          if (!existing) {
            return { ok: false, reason: 'idempotency_lost' };
          }
          return { ok: true, replayed: true, transfer: existing };
        }
        if (isRetryableConflict(error) && attempt < CREATE_ATTEMPTS - 1) {
          continue;
        }
        throw error;
      }
    }
    throw new TransferConcurrencyConflictError();
  }

  async findById(id: string): Promise<StockTransfer | null> {
    const row = await this.prisma.stockTransfer.findUnique({
      where: { id },
      include: transferInclude,
    });
    return row ? mapTransfer(row) : null;
  }

  async cancelIfDraft(
    id: string,
    actor: AuditActor,
  ): Promise<StockTransfer | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status !== 'DRAFT') {
        return null;
      }
      const cancelledAt = new Date();
      const updated = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledByUserId: actor.userId,
          cancelledAt,
        },
        include: transferInclude,
      });
      const transfer = mapTransfer(updated);
      const snapshot = stockTransferCancelledSnapshot({
        cancelledByUserId: actor.userId,
        cancelledAt,
      });
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['stockTransfer.cancel'],
        entityId: transfer.id,
        before: snapshot.before,
        after: snapshot.after,
      });
      return transfer;
    });
  }

  async dispatchIfDraft(
    id: string,
    actor: AuditActor,
  ): Promise<DispatchTransferResult | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      // Status is decided before any write, so a miss can return.
      if (status !== 'DRAFT') {
        return null;
      }
      const transfer = await tx.stockTransfer.findUnique({
        where: { id },
        include: transferInclude,
      });
      if (!transfer) {
        return null;
      }

      const productIds = [
        ...new Set(transfer.lines.map((line) => line.productId)),
      ];
      const products = await lockProductsForShare(tx, productIds);
      if (
        products.length !== productIds.length ||
        products.some((product) => !product.isActive)
      ) {
        return { ok: false, reason: 'product_inactive' };
      }

      const locationIds = [
        ...new Set(
          transfer.lines.flatMap((line) => [
            line.fromLocationId,
            line.toLocationId,
          ]),
        ),
      ];
      const locations = await lockLocationsForShare(tx, locationIds);
      if (
        locations.length !== locationIds.length ||
        locations.some((location) => !location.isActive)
      ) {
        return { ok: false, reason: 'location_inactive' };
      }

      // Header is already locked. Balances follow in (product_id, location_id)
      // order, the same order as allocate and ship, so the locks cannot cycle.
      const locked = await lockBalances(
        tx,
        transfer.lines.map((line) => ({
          productId: line.productId,
          locationId: line.fromLocationId,
        })),
      );
      const available = new Map<string, bigint>();
      for (const row of locked) {
        available.set(
          pairKey(row.product_id, row.location_id),
          parseDecimalStringToScaled(
            availableQuantity(row.on_hand.toFixed(4), row.reserved.toFixed(4)),
          ),
        );
      }
      for (const line of transfer.lines) {
        const key = pairKey(line.productId, line.fromLocationId);
        const left = available.get(key);
        const needed = parseDecimalStringToScaled(line.quantity.toFixed(4));
        if (left === undefined || left < needed) {
          return { ok: false, reason: 'insufficient' };
        }
        available.set(key, left - needed);
      }

      const sourceBins = transfer.lines.map((line) => ({
        productId: line.productId,
        locationId: line.fromLocationId,
      }));
      const before = await readBalances(tx, sourceBins);
      const movementIds: string[] = [];
      for (const line of transfer.lines) {
        const movement = await tx.stockMovement.create({
          data: {
            productId: line.productId,
            locationId: line.fromLocationId,
            type: 'TRANSFER_OUT',
            quantityDelta: line.quantity.negated(),
            createdByUserId: actor.userId,
            idempotencyKey: `transfer-out:${line.id}`,
            stockTransferLineId: line.id,
          },
        });
        movementIds.push(movement.id);
        await tx.stockBalance.update({
          where: {
            productId_locationId: {
              productId: line.productId,
              locationId: line.fromLocationId,
            },
          },
          data: { onHand: { decrement: line.quantity } },
        });
      }

      const dispatchedAt = new Date();
      const updated = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: 'IN_TRANSIT',
          dispatchedByUserId: actor.userId,
          dispatchedAt,
        },
        include: transferInclude,
      });
      const transferOut = mapTransfer(updated);
      const snapshot = stockTransferDispatchedSnapshot({
        dispatchedByUserId: actor.userId,
        dispatchedAt,
      });
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['stockTransfer.dispatch'],
        entityId: transferOut.id,
        before: snapshot.before,
        after: snapshot.after,
        metadata: buildStockEffects(
          before,
          await readBalances(tx, sourceBins),
          movementIds,
        ),
      });
      return { ok: true, transfer: transferOut };
    });
  }

  async receiveIfInTransit(
    id: string,
    actor: AuditActor,
  ): Promise<StockTransfer | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status !== 'IN_TRANSIT') {
        return null;
      }
      const transfer = await tx.stockTransfer.findUnique({
        where: { id },
        include: transferInclude,
      });
      if (!transfer) {
        return null;
      }

      // Lock, but do not reject, inactive products and destination bins.
      // In-transit stock must still be able to land (Stage 6 decision 15).
      // The shared locks make a concurrent deactivation wait and then see
      // the stock this receive posts.
      await lockProductsForShare(
        tx,
        transfer.lines.map((line) => line.productId),
      );
      await lockLocationsForShare(
        tx,
        transfer.lines.map((line) => line.toLocationId),
      );

      // Header first, then destination balances in (product_id, location_id)
      // order. Insert-then-lock matches goods receipt, so a missing bin row
      // can be created without racing another receiver for the same pair.
      const destinations = sortedPairs(
        transfer.lines.map((line) => ({
          productId: line.productId,
          locationId: line.toLocationId,
        })),
      );
      for (const pair of destinations) {
        await tx.$executeRaw`
          INSERT INTO stock_balances (product_id, location_id, on_hand, reserved, updated_at)
          VALUES (${pair.productId}, ${pair.locationId}, 0, 0, NOW())
          ON CONFLICT (product_id, location_id) DO NOTHING
        `;
        const locked = await tx.$queryRaw<Array<{ product_id: string }>>`
          SELECT product_id
          FROM stock_balances
          WHERE product_id = ${pair.productId}
            AND location_id = ${pair.locationId}
          FOR UPDATE
        `;
        if (!locked[0]) {
          throw new BalanceLockError();
        }
      }

      const before = await readBalances(tx, destinations);
      const movementIds: string[] = [];
      for (const line of transfer.lines) {
        const movement = await tx.stockMovement.create({
          data: {
            productId: line.productId,
            locationId: line.toLocationId,
            type: 'TRANSFER_IN',
            quantityDelta: line.quantity,
            createdByUserId: actor.userId,
            idempotencyKey: `transfer-in:${line.id}`,
            stockTransferLineId: line.id,
          },
        });
        movementIds.push(movement.id);
        await tx.stockBalance.update({
          where: {
            productId_locationId: {
              productId: line.productId,
              locationId: line.toLocationId,
            },
          },
          data: { onHand: { increment: line.quantity } },
        });
      }

      const receivedAt = new Date();
      const updated = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: 'RECEIVED',
          receivedByUserId: actor.userId,
          receivedAt,
        },
        include: transferInclude,
      });
      const received = mapTransfer(updated);
      const snapshot = stockTransferReceivedSnapshot({
        receivedByUserId: actor.userId,
        receivedAt,
      });
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['stockTransfer.receive'],
        entityId: received.id,
        before: snapshot.before,
        after: snapshot.after,
        metadata: buildStockEffects(
          before,
          await readBalances(tx, destinations),
          movementIds,
        ),
      });
      return received;
    });
  }

  async list(
    query: StockTransferListQuery,
  ): Promise<{ items: StockTransferHeader[]; total: number }> {
    const where: Prisma.StockTransferWhereInput = {
      status: query.status,
      fromWarehouseId: query.fromWarehouseId,
      toWarehouseId: query.toWarehouseId,
      number: query.search
        ? { contains: query.search, mode: 'insensitive' }
        : undefined,
      lines: query.productId
        ? { some: { productId: query.productId } }
        : undefined,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.stockTransfer.findMany({
        where,
        orderBy: parseSort(query.sort, STOCK_TRANSFER_SORT_FIELDS),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.stockTransfer.count({ where }),
    ]);
    return { items: rows.map(mapHeader), total };
  }

  private async insertTransfer(
    tx: Prisma.TransactionClient,
    input: CreateTransferPersistInput,
  ): Promise<CreateTransferPersistResult> {
    const fromWarehouse = await tx.warehouse.findUnique({
      where: { id: input.fromWarehouseId },
    });
    if (!fromWarehouse) {
      return { ok: false, reason: 'warehouse_not_found' };
    }
    const toWarehouse =
      input.toWarehouseId === input.fromWarehouseId
        ? fromWarehouse
        : await tx.warehouse.findUnique({
            where: { id: input.toWarehouseId },
          });
    if (!toWarehouse) {
      return { ok: false, reason: 'warehouse_not_found' };
    }
    if (!fromWarehouse.isActive || !toWarehouse.isActive) {
      return { ok: false, reason: 'warehouse_inactive' };
    }

    const productIds = [...new Set(input.lines.map((line) => line.productId))];
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
    });
    if (products.length !== productIds.length) {
      return { ok: false, reason: 'product_not_found' };
    }
    if (products.some((product) => !product.isActive)) {
      return { ok: false, reason: 'product_inactive' };
    }

    const locationIds = [
      ...new Set(
        input.lines.flatMap((line) => [line.fromLocationId, line.toLocationId]),
      ),
    ];
    const locations = await tx.location.findMany({
      where: { id: { in: locationIds } },
    });
    const locationsById = new Map(
      locations.map((location) => [location.id, location]),
    );
    for (const [index, line] of input.lines.entries()) {
      const fromLocation = locationsById.get(line.fromLocationId);
      const toLocation = locationsById.get(line.toLocationId);
      if (!fromLocation || !toLocation) {
        return { ok: false, reason: 'location_not_found' };
      }
      if (fromLocation.warehouseId !== input.fromWarehouseId) {
        return {
          ok: false,
          reason: 'location_wrong_warehouse',
          detail: `lines[${index}].fromLocationId is outside the source warehouse`,
        };
      }
      if (toLocation.warehouseId !== input.toWarehouseId) {
        return {
          ok: false,
          reason: 'location_wrong_warehouse',
          detail: `lines[${index}].toLocationId is outside the destination warehouse`,
        };
      }
    }
    for (const line of input.lines) {
      const fromLocation = locationsById.get(line.fromLocationId);
      const toLocation = locationsById.get(line.toLocationId);
      if (!fromLocation?.isActive || !toLocation?.isActive) {
        return { ok: false, reason: 'location_inactive' };
      }
    }

    const number = await nextTransferNumber(tx);
    const created = await tx.stockTransfer.create({
      data: {
        number,
        fromWarehouseId: input.fromWarehouseId,
        toWarehouseId: input.toWarehouseId,
        status: 'DRAFT',
        note: input.note,
        createdByUserId: input.actor.userId,
        idempotencyKey: input.idempotencyKey,
        lines: {
          create: input.lines.map((line, index) => ({
            lineNumber: index + 1,
            productId: line.productId,
            fromLocationId: line.fromLocationId,
            toLocationId: line.toLocationId,
            quantity: new Prisma.Decimal(line.quantity),
          })),
        },
      },
      include: transferInclude,
    });
    const transfer = mapTransfer(created);
    const snapshot = stockTransferCreatedSnapshot({
      number: transfer.number,
      fromWarehouseId: transfer.fromWarehouseId,
      toWarehouseId: transfer.toWarehouseId,
      status: transfer.status,
      note: transfer.note,
      lineCount: transfer.lines.length,
    });
    await writeAudit(tx, {
      actor: input.actor,
      ...AUDITED_WRITES['stockTransfer.create'],
      entityId: transfer.id,
      before: snapshot.before,
      after: snapshot.after,
    });
    return { ok: true, replayed: false, transfer };
  }
}

async function nextTransferNumber(
  tx: Prisma.TransactionClient,
): Promise<string> {
  const locked = await tx.$queryRaw<Array<{ value: string }>>`
    SELECT value
    FROM schema_meta
    WHERE key = ${STOCK_TRANSFER_SEQUENCE_KEY}
    FOR UPDATE
  `;
  const sequence = locked.length === 0 ? 1 : Number(locked[0].value) + 1;
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new TransferConcurrencyConflictError();
  }
  if (locked.length === 0) {
    await tx.schemaMeta.create({
      data: { key: STOCK_TRANSFER_SEQUENCE_KEY, value: String(sequence) },
    });
  } else {
    await tx.schemaMeta.update({
      where: { key: STOCK_TRANSFER_SEQUENCE_KEY },
      data: { value: String(sequence) },
    });
  }
  return `TR-${String(sequence).padStart(STOCK_TRANSFER_NUMBER_WIDTH, '0')}`;
}

async function lockStatus(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<string | null> {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT status
    FROM stock_transfers
    WHERE id = ${id}
    FOR UPDATE
  `;
  return rows[0]?.status ?? null;
}

function mapLine(row: TransferLineRow): StockTransferLine {
  return {
    id: row.id,
    lineNumber: row.lineNumber,
    productId: row.productId,
    productSku: row.product.sku,
    fromLocationId: row.fromLocationId,
    fromLocationCode: row.fromLocation.code,
    toLocationId: row.toLocationId,
    toLocationCode: row.toLocation.code,
    quantity: row.quantity.toFixed(4),
  };
}

function mapHeader(row: PrismaStockTransfer): StockTransferHeader {
  return {
    id: row.id,
    number: row.number,
    fromWarehouseId: row.fromWarehouseId,
    toWarehouseId: row.toWarehouseId,
    status: row.status,
    note: row.note,
    createdByUserId: row.createdByUserId,
    dispatchedByUserId: row.dispatchedByUserId,
    dispatchedAt: row.dispatchedAt,
    receivedByUserId: row.receivedByUserId,
    receivedAt: row.receivedAt,
    cancelledByUserId: row.cancelledByUserId,
    cancelledAt: row.cancelledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapTransfer(row: TransferWithLines): StockTransfer {
  return {
    ...mapHeader(row),
    lines: row.lines.map(mapLine),
  };
}

function uniqueFields(error: unknown): string[] {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return [];
  }
  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.map(String);
  }
  if (typeof target === 'string') {
    return [target];
  }
  return [];
}

function isIdempotencyConflict(error: unknown): boolean {
  return uniqueFields(error).some((field) => field.includes('idempotency'));
}

class BalanceLockError extends Error {
  constructor() {
    super('stock balance row missing after insert');
    this.name = 'BalanceLockError';
  }
}

type BalancePair = { productId: string; locationId: string };

type LockedBalance = {
  product_id: string;
  location_id: string;
  on_hand: Prisma.Decimal;
  reserved: Prisma.Decimal;
};

function pairKey(productId: string, locationId: string): string {
  return `${productId}\0${locationId}`;
}

function sortedPairs(pairs: BalancePair[]): BalancePair[] {
  return [
    ...new Map(
      pairs.map((pair) => [pairKey(pair.productId, pair.locationId), pair]),
    ).values(),
  ].sort((left, right) => {
    if (left.productId === right.productId) {
      return left.locationId < right.locationId
        ? -1
        : left.locationId > right.locationId
          ? 1
          : 0;
    }
    return left.productId < right.productId ? -1 : 1;
  });
}

async function lockBalances(
  tx: Prisma.TransactionClient,
  pairs: BalancePair[],
): Promise<LockedBalance[]> {
  const keys = sortedPairs(pairs);
  if (keys.length === 0) {
    return [];
  }
  const tuples = Prisma.join(
    keys.map((key) => Prisma.sql`(${key.productId}, ${key.locationId})`),
  );
  return tx.$queryRaw<LockedBalance[]>`
    SELECT product_id, location_id, on_hand, reserved
    FROM stock_balances
    WHERE (product_id, location_id) IN (${tuples})
    ORDER BY product_id, location_id
    FOR UPDATE
  `;
}

function isRetryableConflict(error: unknown): boolean {
  const fields = uniqueFields(error);
  if (fields.length === 0 || isIdempotencyConflict(error)) {
    return false;
  }
  return fields.some(
    (field) => field === 'key' || field === 'number' || field.endsWith('_key'),
  );
}
