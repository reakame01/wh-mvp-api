import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type SalesOrder as PrismaSalesOrder,
  type SalesOrderLine as PrismaSalesOrderLine,
} from '@prisma/client';
import {
  CreateSalesOrderPersistInput,
  CreateSalesOrderPersistResult,
  ConfirmResult,
  SalesOrderListQuery,
  SalesOrderQueryPort,
  SalesOrderRepositoryPort,
  SalesOrderTransitionPort,
} from '../../application/outbound/ports/sales-order.repository.port';
import { OutboundConcurrencyConflictError } from '../../domain/outbound/outbound.errors';
import type {
  SalesOrder,
  SalesOrderHeader,
  SalesOrderLine,
} from '../../domain/outbound/sales-order';
import { PrismaService } from '../prisma/prisma.service';
import { parseSort } from '../master-data/sort';

const SALES_ORDER_SEQUENCE_KEY = 'sales_order_seq';
const SALES_ORDER_NUMBER_WIDTH = 6;
const CREATE_ATTEMPTS = 3;
const SALES_ORDER_SORT_FIELDS = [
  'createdAt',
  'number',
  'status',
  'requestedShipAt',
] as const;

type SalesOrderWithLines = PrismaSalesOrder & {
  lines: PrismaSalesOrderLine[];
};

@Injectable()
export class PrismaSalesOrderRepository
  implements
    SalesOrderRepositoryPort,
    SalesOrderTransitionPort,
    SalesOrderQueryPort
{
  constructor(private readonly prisma: PrismaService) {}

  async findByIdempotency(
    createdByUserId: string,
    idempotencyKey: string,
  ): Promise<SalesOrder | null> {
    const row = await this.prisma.salesOrder.findUnique({
      where: {
        createdByUserId_idempotencyKey: { createdByUserId, idempotencyKey },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    return row ? mapOrder(row) : null;
  }

  async create(
    input: CreateSalesOrderPersistInput,
  ): Promise<CreateSalesOrderPersistResult> {
    for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.$transaction((tx) =>
          this.insertSalesOrder(tx, input),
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
          return { ok: true, replayed: true, order: existing };
        }
        if (isRetryableConflict(error) && attempt < CREATE_ATTEMPTS - 1) {
          continue;
        }
        throw error;
      }
    }
    throw new OutboundConcurrencyConflictError();
  }

  async findById(id: string): Promise<SalesOrder | null> {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    return row ? mapOrder(row) : null;
  }

  async confirmIfDraft(id: string): Promise<ConfirmResult | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status !== 'DRAFT') {
        return null;
      }
      const order = await tx.salesOrder.findUnique({
        where: { id },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      if (!order) {
        return null;
      }
      const customer = await tx.customer.findUnique({
        where: { id: order.customerId },
      });
      if (!customer || !customer.isActive) {
        return { ok: false, reason: 'customer_inactive' };
      }
      const productIds = order.lines.map((line) => line.productId);
      const products = await tx.product.findMany({
        where: { id: { in: productIds } },
      });
      if (products.some((product) => !product.isActive)) {
        return { ok: false, reason: 'product_inactive' };
      }
      const updated = await tx.salesOrder.update({
        where: { id },
        data: { status: 'CONFIRMED' },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      return { ok: true, order: mapOrder(updated) };
    });
  }

  async cancelIfAllowed(id: string): Promise<SalesOrder | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status === null) {
        return null;
      }
      const allowed = status === 'DRAFT' || status === 'CONFIRMED';
      if (!allowed) {
        return null;
      }
      const updated = await tx.salesOrder.update({
        where: { id },
        data: { status: 'CANCELLED' },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      return mapOrder(updated);
    });
  }

  async list(
    query: SalesOrderListQuery,
  ): Promise<{ items: SalesOrderHeader[]; total: number }> {
    const where: Prisma.SalesOrderWhereInput = {
      status: query.status,
      customerId: query.customerId,
      warehouseId: query.warehouseId,
      number: query.search
        ? { contains: query.search, mode: 'insensitive' }
        : undefined,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.salesOrder.findMany({
        where,
        orderBy: parseSort(query.sort, SALES_ORDER_SORT_FIELDS),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.salesOrder.count({ where }),
    ]);
    return { items: rows.map(mapHeader), total };
  }

  private async insertSalesOrder(
    tx: Prisma.TransactionClient,
    input: CreateSalesOrderPersistInput,
  ): Promise<CreateSalesOrderPersistResult> {
    const customer = await tx.customer.findUnique({
      where: { id: input.customerId },
    });
    if (!customer) {
      return { ok: false, reason: 'customer_not_found' };
    }
    if (!customer.isActive) {
      return { ok: false, reason: 'customer_inactive' };
    }

    const warehouse = await tx.warehouse.findUnique({
      where: { id: input.warehouseId },
    });
    if (!warehouse) {
      return { ok: false, reason: 'warehouse_not_found' };
    }
    if (!warehouse.isActive) {
      return { ok: false, reason: 'warehouse_inactive' };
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

    const number = await nextSalesOrderNumber(tx);
    const created = await tx.salesOrder.create({
      data: {
        number,
        customerId: input.customerId,
        warehouseId: input.warehouseId,
        status: 'DRAFT',
        requestedShipAt: input.requestedShipAt,
        createdByUserId: input.createdByUserId,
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
    return { ok: true, replayed: false, order: mapOrder(created) };
  }
}

async function nextSalesOrderNumber(
  tx: Prisma.TransactionClient,
): Promise<string> {
  const locked = await tx.$queryRaw<Array<{ value: string }>>`
    SELECT value
    FROM schema_meta
    WHERE key = ${SALES_ORDER_SEQUENCE_KEY}
    FOR UPDATE
  `;
  const sequence = locked.length === 0 ? 1 : Number(locked[0].value) + 1;
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new OutboundConcurrencyConflictError();
  }
  if (locked.length === 0) {
    await tx.schemaMeta.create({
      data: { key: SALES_ORDER_SEQUENCE_KEY, value: String(sequence) },
    });
  } else {
    await tx.schemaMeta.update({
      where: { key: SALES_ORDER_SEQUENCE_KEY },
      data: { value: String(sequence) },
    });
  }
  return `SO-${String(sequence).padStart(SALES_ORDER_NUMBER_WIDTH, '0')}`;
}

async function lockStatus(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<string | null> {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT status
    FROM sales_orders
    WHERE id = ${id}
    FOR UPDATE
  `;
  return rows[0]?.status ?? null;
}

function mapLine(row: PrismaSalesOrderLine): SalesOrderLine {
  return {
    id: row.id,
    lineNumber: row.lineNumber,
    productId: row.productId,
    orderedQty: row.orderedQty.toFixed(4),
  };
}

function mapHeader(row: PrismaSalesOrder): SalesOrderHeader {
  return {
    id: row.id,
    number: row.number,
    customerId: row.customerId,
    warehouseId: row.warehouseId,
    status: row.status,
    requestedShipAt: row.requestedShipAt,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapOrder(row: SalesOrderWithLines): SalesOrder {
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
