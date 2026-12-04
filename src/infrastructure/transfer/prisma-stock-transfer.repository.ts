import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type StockTransfer as PrismaStockTransfer,
  type StockTransferLine as PrismaStockTransferLine,
} from '@prisma/client';
import {
  CreateTransferPersistInput,
  CreateTransferPersistResult,
  StockTransferListQuery,
  StockTransferQueryPort,
  StockTransferRepositoryPort,
  StockTransferTransitionPort,
} from '../../application/transfer/ports/stock-transfer.repository.port';
import { TransferConcurrencyConflictError } from '../../domain/transfer/transfer.errors';
import type {
  StockTransfer,
  StockTransferHeader,
  StockTransferLine,
} from '../../domain/transfer/stock-transfer';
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
    StockTransferQueryPort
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
            input.createdByUserId,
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
    userId: string,
  ): Promise<StockTransfer | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status !== 'DRAFT') {
        return null;
      }
      const updated = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledByUserId: userId,
          cancelledAt: new Date(),
        },
        include: transferInclude,
      });
      return mapTransfer(updated);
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
        createdByUserId: input.createdByUserId,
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
    return { ok: true, replayed: false, transfer: mapTransfer(created) };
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

function isRetryableConflict(error: unknown): boolean {
  const fields = uniqueFields(error);
  if (fields.length === 0 || isIdempotencyConflict(error)) {
    return false;
  }
  return fields.some(
    (field) => field === 'key' || field === 'number' || field.endsWith('_key'),
  );
}
