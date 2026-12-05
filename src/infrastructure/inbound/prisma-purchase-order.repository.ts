import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type PurchaseOrder as PrismaPurchaseOrder,
  type PurchaseOrderLine as PrismaPurchaseOrderLine,
} from '@prisma/client';
import type { AuditActor } from '../../application/audit/audit-entry';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import {
  purchaseOrderCancelledSnapshot,
  purchaseOrderCreatedSnapshot,
  purchaseOrderSubmittedSnapshot,
} from '../../application/audit/document-snapshots';
import {
  CreatePurchaseOrderPersistInput,
  CreatePurchaseOrderPersistResult,
  PurchaseOrderListQuery,
  PurchaseOrderQueryPort,
  PurchaseOrderRepositoryPort,
  PurchaseOrderTransitionPort,
} from '../../application/inbound/ports/purchase-order.repository.port';
import { InboundConcurrencyConflictError } from '../../domain/inbound/inbound.errors';
import type {
  PurchaseOrder,
  PurchaseOrderHeader,
  PurchaseOrderLine,
} from '../../domain/inbound/purchase-order';
import { writeAudit } from '../audit/write-audit';
import { PrismaService } from '../prisma/prisma.service';
import { parseSort } from '../master-data/sort';

const PURCHASE_ORDER_SEQUENCE_KEY = 'purchase_order_seq';
const PURCHASE_ORDER_NUMBER_WIDTH = 6;
const CREATE_ATTEMPTS = 3;
const PURCHASE_ORDER_SORT_FIELDS = [
  'createdAt',
  'number',
  'status',
  'expectedAt',
] as const;

type PurchaseOrderWithLines = PrismaPurchaseOrder & {
  lines: PrismaPurchaseOrderLine[];
};

@Injectable()
export class PrismaPurchaseOrderRepository
  implements
    PurchaseOrderRepositoryPort,
    PurchaseOrderTransitionPort,
    PurchaseOrderQueryPort
{
  constructor(private readonly prisma: PrismaService) {}

  async findByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<PurchaseOrder | null> {
    const row = await this.prisma.purchaseOrder.findUnique({
      where: {
        createdByUserId_idempotencyKey: { createdByUserId, idempotencyKey },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    return row ? mapOrder(row) : null;
  }

  async create(
    input: CreatePurchaseOrderPersistInput,
  ): Promise<CreatePurchaseOrderPersistResult> {
    for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.$transaction((tx) =>
          this.insertPurchaseOrder(tx, input),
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
          return { ok: true, replayed: true, order: existing };
        }
        if (isRetryableConflict(error) && attempt < CREATE_ATTEMPTS - 1) {
          continue;
        }
        throw error;
      }
    }
    throw new InboundConcurrencyConflictError();
  }

  async findById(id: string): Promise<PurchaseOrder | null> {
    const row = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    return row ? mapOrder(row) : null;
  }

  async hasGoodsReceipt(purchaseOrderId: string): Promise<boolean> {
    const count = await this.prisma.goodsReceipt.count({
      where: { purchaseOrderId },
    });
    return count > 0;
  }

  async submitIfDraft(
    id: string,
    actor: AuditActor,
  ): Promise<PurchaseOrder | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status !== 'DRAFT') {
        return null;
      }
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'ORDERED' },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      const order = mapOrder(updated);
      const snapshot = purchaseOrderSubmittedSnapshot();
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['purchaseOrder.submit'],
        entityId: order.id,
        before: snapshot.before,
        after: snapshot.after,
      });
      return order;
    });
  }

  async cancelIfAllowed(
    id: string,
    actor: AuditActor,
  ): Promise<PurchaseOrder | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status === null) {
        return null;
      }
      const receipts = await tx.goodsReceipt.count({
        where: { purchaseOrderId: id },
      });
      const allowed =
        status === 'DRAFT' || (status === 'ORDERED' && receipts === 0);
      if (!allowed) {
        return null;
      }
      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'CANCELLED' },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      const order = mapOrder(updated);
      const snapshot = purchaseOrderCancelledSnapshot(status);
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['purchaseOrder.cancel'],
        entityId: order.id,
        before: snapshot.before,
        after: snapshot.after,
      });
      return order;
    });
  }

  async list(
    query: PurchaseOrderListQuery,
  ): Promise<{ items: PurchaseOrderHeader[]; total: number }> {
    const where: Prisma.PurchaseOrderWhereInput = {
      status: query.status,
      supplierId: query.supplierId,
      number: query.search
        ? { contains: query.search, mode: 'insensitive' }
        : undefined,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.purchaseOrder.findMany({
        where,
        orderBy: parseSort(query.sort, PURCHASE_ORDER_SORT_FIELDS),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    return { items: rows.map(mapHeader), total };
  }

  private async insertPurchaseOrder(
    tx: Prisma.TransactionClient,
    input: CreatePurchaseOrderPersistInput,
  ): Promise<CreatePurchaseOrderPersistResult> {
    const supplier = await tx.supplier.findUnique({
      where: { id: input.supplierId },
    });
    if (!supplier) {
      return { ok: false, reason: 'supplier_not_found' };
    }
    if (!supplier.isActive) {
      return { ok: false, reason: 'supplier_inactive' };
    }

    const productIds = input.lines.map((line) => line.productId);
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
    });
    if (products.length !== productIds.length) {
      return { ok: false, reason: 'product_not_found' };
    }
    if (products.some((product) => !product.isActive)) {
      return { ok: false, reason: 'product_inactive' };
    }

    const number = await nextPurchaseOrderNumber(tx);
    const created = await tx.purchaseOrder.create({
      data: {
        number,
        supplierId: input.supplierId,
        status: 'DRAFT',
        expectedAt: input.expectedAt,
        createdByUserId: input.actor.userId,
        idempotencyKey: input.idempotencyKey,
        lines: {
          create: input.lines.map((line, index) => ({
            lineNumber: index + 1,
            productId: line.productId,
            orderedQty: new Prisma.Decimal(line.orderedQty),
          })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    const order = mapOrder(created);
    const snapshot = purchaseOrderCreatedSnapshot({
      number: order.number,
      supplierId: order.supplierId,
      status: order.status,
      expectedAt: order.expectedAt,
      lineCount: order.lines.length,
    });
    await writeAudit(tx, {
      actor: input.actor,
      ...AUDITED_WRITES['purchaseOrder.create'],
      entityId: order.id,
      before: snapshot.before,
      after: snapshot.after,
    });
    return { ok: true, replayed: false, order };
  }
}

async function nextPurchaseOrderNumber(
  tx: Prisma.TransactionClient,
): Promise<string> {
  const locked = await tx.$queryRaw<Array<{ value: string }>>`
    SELECT value
    FROM schema_meta
    WHERE key = ${PURCHASE_ORDER_SEQUENCE_KEY}
    FOR UPDATE
  `;
  const sequence = locked.length === 0 ? 1 : Number(locked[0].value) + 1;
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new InboundConcurrencyConflictError();
  }
  if (locked.length === 0) {
    await tx.schemaMeta.create({
      data: { key: PURCHASE_ORDER_SEQUENCE_KEY, value: String(sequence) },
    });
  } else {
    await tx.schemaMeta.update({
      where: { key: PURCHASE_ORDER_SEQUENCE_KEY },
      data: { value: String(sequence) },
    });
  }
  return `PO-${String(sequence).padStart(PURCHASE_ORDER_NUMBER_WIDTH, '0')}`;
}

async function lockStatus(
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

function mapLine(row: PrismaPurchaseOrderLine): PurchaseOrderLine {
  return {
    id: row.id,
    lineNumber: row.lineNumber,
    productId: row.productId,
    orderedQty: row.orderedQty.toFixed(4),
    receivedQty: row.receivedQty.toFixed(4),
  };
}

function mapHeader(row: PrismaPurchaseOrder): PurchaseOrderHeader {
  return {
    id: row.id,
    number: row.number,
    supplierId: row.supplierId,
    status: row.status,
    expectedAt: row.expectedAt,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapOrder(row: PurchaseOrderWithLines): PurchaseOrder {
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
