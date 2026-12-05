import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type GoodsReceipt as PrismaGoodsReceipt,
  type GoodsReceiptLine as PrismaGoodsReceiptLine,
  type PurchaseOrder as PrismaPurchaseOrder,
  type PurchaseOrderLine as PrismaPurchaseOrderLine,
} from '@prisma/client';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import {
  goodsReceiptSnapshot,
  purchaseOrderStatusMetadata,
} from '../../application/audit/document-snapshots';
import {
  buildStockEffects,
  type BalanceSnapshot,
} from '../../application/audit/stock-effects';
import {
  GoodsReceipt,
  GoodsReceiptHeader,
  GoodsReceiptListQuery,
  GoodsReceiptQueryPort,
  GoodsReceiptRepositoryPort,
  RecordGoodsReceiptInput,
  RecordGoodsReceiptResult,
} from '../../application/inbound/ports/goods-receipt.repository.port';
import {
  InboundConcurrencyConflictError,
  InboundOverReceiptError,
} from '../../domain/inbound/inbound.errors';
import {
  receiveQuantity,
  statusAfterReceipt,
} from '../../domain/inbound/goods-receipt';
import type { PurchaseOrderStatus } from '../../domain/inbound/purchase-order';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../../domain/stock/quantity';
import { readBalances } from '../audit/read-balances';
import { writeAudit } from '../audit/write-audit';
import { parseSort } from '../master-data/sort';
import {
  lockLocationsForShare,
  lockProductsForShare,
} from '../prisma/master-row-locks';
import { PrismaService } from '../prisma/prisma.service';

const GOODS_RECEIPT_SEQUENCE_KEY = 'goods_receipt_seq';
const GOODS_RECEIPT_NUMBER_WIDTH = 6;
const CREATE_ATTEMPTS = 3;
const GOODS_RECEIPT_SORT_FIELDS = ['createdAt', 'number'] as const;

const RECEIPT_INCLUDE = {
  lines: {
    orderBy: { lineNumber: 'asc' as const },
    include: { purchaseOrderLine: true },
  },
  purchaseOrder: true,
};

type ReceiptRow = PrismaGoodsReceipt & {
  lines: Array<
    PrismaGoodsReceiptLine & { purchaseOrderLine: PrismaPurchaseOrderLine }
  >;
  purchaseOrder: PrismaPurchaseOrder;
};

type LockedLine = {
  id: string;
  line_number: number;
  product_id: string;
  ordered_qty: Prisma.Decimal;
  received_qty: Prisma.Decimal;
};

class BalanceLockError extends Error {
  constructor() {
    super('stock balance row missing after insert');
    this.name = 'BalanceLockError';
  }
}

@Injectable()
export class PrismaGoodsReceiptRepository
  implements GoodsReceiptRepositoryPort, GoodsReceiptQueryPort
{
  constructor(private readonly prisma: PrismaService) {}

  async findByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<GoodsReceipt | null> {
    const row = await this.prisma.goodsReceipt.findUnique({
      where: {
        createdByUserId_idempotencyKey: { createdByUserId, idempotencyKey },
      },
      include: RECEIPT_INCLUDE,
    });
    return row ? mapReceipt(row) : null;
  }

  async findById(id: string): Promise<GoodsReceipt | null> {
    const row = await this.prisma.goodsReceipt.findUnique({
      where: { id },
      include: RECEIPT_INCLUDE,
    });
    return row ? mapReceipt(row) : null;
  }

  async list(
    query: GoodsReceiptListQuery,
  ): Promise<{ items: GoodsReceiptHeader[]; total: number }> {
    const where: Prisma.GoodsReceiptWhereInput = {};
    if (query.purchaseOrderId) {
      where.purchaseOrderId = query.purchaseOrderId;
    }
    if (query.search) {
      where.number = { contains: query.search, mode: 'insensitive' };
    }
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.goodsReceipt.findMany({
        where,
        include: { purchaseOrder: true },
        orderBy: parseSort(query.sort, GOODS_RECEIPT_SORT_FIELDS),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.goodsReceipt.count({ where }),
    ]);
    return {
      items: rows.map((row) => mapHeader(row, row.purchaseOrder.status)),
      total,
    };
  }

  async record(
    input: RecordGoodsReceiptInput,
  ): Promise<RecordGoodsReceiptResult> {
    for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.$transaction((tx) => this.post(tx, input));
      } catch (error) {
        if (error instanceof InboundOverReceiptError) {
          return { ok: false, reason: 'over_receipt' };
        }
        if (isIdempotencyConflict(error)) {
          const existing = await this.findByIdempotency(
            input.actor.userId,
            input.idempotencyKey,
          );
          if (!existing) {
            return { ok: false, reason: 'idempotency_lost' };
          }
          return { ok: true, replayed: true, receipt: existing };
        }
        if (isRetryableConflict(error)) {
          if (attempt < CREATE_ATTEMPTS - 1) {
            continue;
          }
          throw new InboundConcurrencyConflictError();
        }
        if (error instanceof BalanceLockError) {
          throw new InboundConcurrencyConflictError();
        }
        throw error;
      }
    }
    throw new InboundConcurrencyConflictError();
  }

  private async post(
    tx: Prisma.TransactionClient,
    input: RecordGoodsReceiptInput,
  ): Promise<RecordGoodsReceiptResult> {
    const status = await lockPurchaseOrderStatus(tx, input.purchaseOrderId);
    // A request with the same key may have committed while this one waited
    // for the header lock; its receipt must win over status or quantity checks.
    const committed = await tx.goodsReceipt.findUnique({
      where: {
        createdByUserId_idempotencyKey: {
          createdByUserId: input.actor.userId,
          idempotencyKey: input.idempotencyKey,
        },
      },
      include: RECEIPT_INCLUDE,
    });
    if (committed) {
      return { ok: true, replayed: true, receipt: mapReceipt(committed) };
    }
    if (!status) {
      return { ok: false, reason: 'purchase_order_not_found' };
    }
    if (status !== 'ORDERED' && status !== 'PARTIALLY_RECEIVED') {
      return { ok: false, reason: 'invalid_transition' };
    }

    const lockedLines = await lockPurchaseOrderLines(tx, input.purchaseOrderId);
    const linesById = new Map(lockedLines.map((line) => [line.id, line]));
    const accepted: Array<{
      purchaseOrderLineId: string;
      locationId: string;
      productId: string;
      quantityReceived: string;
      receivedQty: string;
    }> = [];

    for (const line of input.lines) {
      const locked = linesById.get(line.purchaseOrderLineId);
      if (!locked) {
        return { ok: false, reason: 'line_not_found' };
      }
      let receivedQty: string;
      try {
        receivedQty = receiveQuantity(
          decimalToString(locked.ordered_qty),
          decimalToString(locked.received_qty),
          line.quantityReceived,
        );
      } catch (error) {
        if (error instanceof InboundOverReceiptError) {
          return { ok: false, reason: 'over_receipt' };
        }
        throw error;
      }
      accepted.push({
        purchaseOrderLineId: locked.id,
        locationId: line.locationId,
        productId: locked.product_id,
        quantityReceived: line.quantityReceived,
        receivedQty,
      });
    }

    const productIds = [...new Set(accepted.map((line) => line.productId))];
    const products = await lockProductsForShare(tx, productIds);
    if (products.length !== productIds.length) {
      return { ok: false, reason: 'product_not_found' };
    }
    if (products.some((product) => !product.isActive)) {
      return { ok: false, reason: 'product_inactive' };
    }

    const locationIds = [...new Set(accepted.map((line) => line.locationId))];
    const locations = await lockLocationsForShare(tx, locationIds);
    if (locations.length !== locationIds.length) {
      return { ok: false, reason: 'location_not_found' };
    }
    if (locations.some((location) => !location.isActive)) {
      return { ok: false, reason: 'location_inactive' };
    }

    const receivedByLine = new Map(
      accepted.map((line) => [line.purchaseOrderLineId, line.receivedQty]),
    );
    const nextStatus = statusAfterReceipt(
      lockedLines.map((line) => ({
        orderedQty: decimalToString(line.ordered_qty),
        receivedQty:
          receivedByLine.get(line.id) ?? decimalToString(line.received_qty),
      })),
    );

    const number = await nextGoodsReceiptNumber(tx);
    const header = await tx.goodsReceipt.create({
      data: {
        number,
        purchaseOrderId: input.purchaseOrderId,
        createdByUserId: input.actor.userId,
        idempotencyKey: input.idempotencyKey,
      },
    });
    for (const [index, line] of accepted.entries()) {
      await tx.goodsReceiptLine.create({
        data: {
          goodsReceiptId: header.id,
          purchaseOrderId: input.purchaseOrderId,
          lineNumber: index + 1,
          purchaseOrderLineId: line.purchaseOrderLineId,
          locationId: line.locationId,
          quantityReceived: new Prisma.Decimal(line.quantityReceived),
        },
      });
    }
    const created = await tx.goodsReceipt.findUniqueOrThrow({
      where: { id: header.id },
      include: RECEIPT_INCLUDE,
    });

    const ledger = await postLedger(tx, created, accepted, input.actor.userId);

    for (const line of accepted) {
      await tx.purchaseOrderLine.update({
        where: { id: line.purchaseOrderLineId },
        data: { receivedQty: new Prisma.Decimal(line.receivedQty) },
      });
    }
    await tx.purchaseOrder.update({
      where: { id: input.purchaseOrderId },
      data: { status: nextStatus },
    });

    const snapshot = goodsReceiptSnapshot({
      purchaseOrderId: input.purchaseOrderId,
      lines: accepted.map((line) => ({
        productId: line.productId,
        locationId: line.locationId,
        quantity: line.quantityReceived,
      })),
    });
    const effects = buildStockEffects(
      ledger.before,
      ledger.after,
      ledger.movementIds,
    );
    await writeAudit(tx, {
      actor: input.actor,
      ...AUDITED_WRITES['goodsReceipt.record'],
      entityId: created.id,
      before: snapshot.before,
      after: snapshot.after,
      metadata: {
        purchaseOrderStatus: purchaseOrderStatusMetadata(status, nextStatus),
        balances: effects.balances,
        movementIds: effects.movementIds,
      },
    });

    return {
      ok: true,
      replayed: false,
      receipt: mapReceipt({
        ...created,
        purchaseOrder: { ...created.purchaseOrder, status: nextStatus },
      }),
    };
  }
}

async function postLedger(
  tx: Prisma.TransactionClient,
  receipt: ReceiptRow,
  accepted: Array<{
    purchaseOrderLineId: string;
    locationId: string;
    productId: string;
    quantityReceived: string;
  }>,
  createdByUserId: string,
): Promise<{
  before: BalanceSnapshot[];
  after: BalanceSnapshot[];
  movementIds: string[];
}> {
  const productByLine = new Map(
    accepted.map((line) => [line.purchaseOrderLineId, line.productId]),
  );
  const balanceKeys = [
    ...new Map(
      receipt.lines.map((line) => {
        const productId = productByLine.get(line.purchaseOrderLineId) ?? '';
        return [
          `${productId}\0${line.locationId}`,
          { productId, locationId: line.locationId },
        ] as const;
      }),
    ).values(),
  ].sort((left, right) => {
    if (left.productId === right.productId) {
      return left.locationId < right.locationId ? -1 : 1;
    }
    return left.productId < right.productId ? -1 : 1;
  });

  const onHand = new Map<string, bigint>();
  for (const key of balanceKeys) {
    await tx.$executeRaw`
      INSERT INTO stock_balances (product_id, location_id, on_hand, reserved, updated_at)
      VALUES (${key.productId}, ${key.locationId}, 0, 0, NOW())
      ON CONFLICT (product_id, location_id) DO NOTHING
    `;
    const locked = await tx.$queryRaw<Array<{ on_hand: Prisma.Decimal }>>`
      SELECT on_hand
      FROM stock_balances
      WHERE product_id = ${key.productId}
        AND location_id = ${key.locationId}
      FOR UPDATE
    `;
    if (!locked[0]) {
      throw new BalanceLockError();
    }
    onHand.set(
      `${key.productId}\0${key.locationId}`,
      parseDecimalStringToScaled(decimalToString(locked[0].on_hand)),
    );
  }

  const before = await readBalances(tx, balanceKeys);
  const movementIds: string[] = [];
  for (const line of receipt.lines) {
    const productId = productByLine.get(line.purchaseOrderLineId) ?? '';
    const mapKey = `${productId}\0${line.locationId}`;
    const current = onHand.get(mapKey);
    const delta = parseDecimalStringToScaled(
      decimalToString(line.quantityReceived),
    );
    if (current === undefined || delta <= 0n) {
      throw new BalanceLockError();
    }
    const next = current + delta;
    onHand.set(mapKey, next);
    const movement = await tx.stockMovement.create({
      data: {
        productId,
        locationId: line.locationId,
        type: 'RECEIPT',
        quantityDelta: line.quantityReceived,
        reasonCode: null,
        note: null,
        createdByUserId,
        idempotencyKey: `grn:${receipt.id}:${line.lineNumber}`,
        goodsReceiptLineId: line.id,
      },
    });
    movementIds.push(movement.id);
    await tx.stockBalance.update({
      where: {
        productId_locationId: {
          productId,
          locationId: line.locationId,
        },
      },
      data: { onHand: new Prisma.Decimal(formatScaledToDecimalString(next)) },
    });
  }
  return {
    before,
    after: await readBalances(tx, balanceKeys),
    movementIds,
  };
}

async function nextGoodsReceiptNumber(
  tx: Prisma.TransactionClient,
): Promise<string> {
  const locked = await tx.$queryRaw<Array<{ value: string }>>`
    SELECT value
    FROM schema_meta
    WHERE key = ${GOODS_RECEIPT_SEQUENCE_KEY}
    FOR UPDATE
  `;
  const sequence = locked.length === 0 ? 1 : Number(locked[0].value) + 1;
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new InboundConcurrencyConflictError();
  }
  if (locked.length === 0) {
    await tx.schemaMeta.create({
      data: { key: GOODS_RECEIPT_SEQUENCE_KEY, value: String(sequence) },
    });
  } else {
    await tx.schemaMeta.update({
      where: { key: GOODS_RECEIPT_SEQUENCE_KEY },
      data: { value: String(sequence) },
    });
  }
  return `GRN-${String(sequence).padStart(GOODS_RECEIPT_NUMBER_WIDTH, '0')}`;
}

async function lockPurchaseOrderStatus(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<string | null> {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT status
    FROM purchase_orders
    WHERE id = ${id}
    FOR UPDATE
  `;
  return rows[0]?.status ?? null;
}

async function lockPurchaseOrderLines(
  tx: Prisma.TransactionClient,
  purchaseOrderId: string,
): Promise<LockedLine[]> {
  return tx.$queryRaw<LockedLine[]>`
    SELECT id, line_number, product_id, ordered_qty, received_qty
    FROM purchase_order_lines
    WHERE purchase_order_id = ${purchaseOrderId}
    ORDER BY line_number ASC, id ASC
    FOR UPDATE
  `;
}

function mapReceipt(row: ReceiptRow): GoodsReceipt {
  return {
    ...mapHeader(row, row.purchaseOrder.status),
    lines: row.lines.map((line) => ({
      id: line.id,
      lineNumber: line.lineNumber,
      purchaseOrderLineId: line.purchaseOrderLineId,
      productId: line.purchaseOrderLine.productId,
      locationId: line.locationId,
      quantityReceived: line.quantityReceived.toFixed(4),
    })),
  };
}

function mapHeader(
  row: PrismaGoodsReceipt,
  purchaseOrderStatus: PurchaseOrderStatus,
): GoodsReceiptHeader {
  return {
    id: row.id,
    number: row.number,
    purchaseOrderId: row.purchaseOrderId,
    purchaseOrderStatus,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
  };
}

function decimalToString(value: Prisma.Decimal | string): string {
  return new Prisma.Decimal(value).toFixed(4);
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
