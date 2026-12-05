import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type SalesOrder as PrismaSalesOrder,
  type SalesOrderLine as PrismaSalesOrderLine,
} from '@prisma/client';
import type { AuditActor } from '../../application/audit/audit-entry';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import {
  salesOrderAllocatedSnapshot,
  salesOrderCancelledSnapshot,
  salesOrderConfirmedSnapshot,
  salesOrderCreatedSnapshot,
  salesOrderPickedSnapshot,
  salesOrderShippedSnapshot,
} from '../../application/audit/document-snapshots';
import {
  buildStockEffects,
  type StockEffects,
} from '../../application/audit/stock-effects';
import {
  AllocateResult,
  CreateSalesOrderPersistInput,
  CreateSalesOrderPersistResult,
  ConfirmResult,
  SalesOrderAllocationPort,
  SalesOrderFulfilmentPort,
  SalesOrderListQuery,
  SalesOrderPickListPort,
  SalesOrderQueryPort,
  SalesOrderRepositoryPort,
  SalesOrderTransitionPort,
} from '../../application/outbound/ports/sales-order.repository.port';
import { planAllocation } from '../../domain/outbound/allocation-plan';
import { OutboundConcurrencyConflictError } from '../../domain/outbound/outbound.errors';
import type {
  PickList,
  PickListItem,
  SalesOrder,
  SalesOrderAllocation,
  SalesOrderHeader,
  SalesOrderLine,
  SalesOrderShipment,
  ShippedAllocation,
} from '../../domain/outbound/sales-order';
import { availableQuantity } from '../../domain/stock/stock-balance';
import { readBalances } from '../audit/read-balances';
import { writeAudit } from '../audit/write-audit';
import { lockProductsForShare } from '../prisma/master-row-locks';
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
    SalesOrderQueryPort,
    SalesOrderAllocationPort,
    SalesOrderPickListPort,
    SalesOrderFulfilmentPort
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
    throw new OutboundConcurrencyConflictError();
  }

  async findById(id: string): Promise<SalesOrder | null> {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    return row ? mapOrder(row) : null;
  }

  async confirmIfDraft(
    id: string,
    actor: AuditActor,
  ): Promise<ConfirmResult | null> {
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
      const confirmed = mapOrder(updated);
      const snapshot = salesOrderConfirmedSnapshot();
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['salesOrder.confirm'],
        entityId: confirmed.id,
        before: snapshot.before,
        after: snapshot.after,
      });
      return { ok: true, order: confirmed };
    });
  }

  async cancelIfAllowed(
    id: string,
    actor: AuditActor,
  ): Promise<SalesOrder | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (
        status !== 'DRAFT' &&
        status !== 'CONFIRMED' &&
        status !== 'ALLOCATED' &&
        status !== 'PICKED'
      ) {
        return null;
      }
      const effects =
        status === 'ALLOCATED' || status === 'PICKED'
          ? await releaseActiveAllocations(tx, id)
          : null;
      const updated = await tx.salesOrder.update({
        where: { id },
        data: { status: 'CANCELLED' },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      const cancelled = mapOrder(updated);
      const snapshot = salesOrderCancelledSnapshot(status);
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['salesOrder.cancel'],
        entityId: cancelled.id,
        before: snapshot.before,
        after: snapshot.after,
        metadata: effects,
      });
      return cancelled;
    });
  }

  async pickIfAllocated(
    id: string,
    actor: AuditActor,
  ): Promise<SalesOrder | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status !== 'ALLOCATED') {
        return null;
      }
      const updated = await tx.salesOrder.update({
        where: { id },
        data: { status: 'PICKED' },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      const picked = mapOrder(updated);
      const snapshot = salesOrderPickedSnapshot();
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['salesOrder.pick'],
        entityId: picked.id,
        before: snapshot.before,
        after: snapshot.after,
      });
      return picked;
    });
  }

  async shipIfPicked(
    id: string,
    actor: AuditActor,
  ): Promise<SalesOrderShipment | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      // Status is decided before any write, so a miss can return.
      if (status !== 'PICKED') {
        return null;
      }
      const allocations = await tx.stockAllocation.findMany({
        where: { salesOrderId: id, status: 'ACTIVE' },
        include: { location: true, salesOrderLine: true },
      });
      // Same lock order as allocate and release: header, then balances.
      await lockAllocationBalances(tx, allocations);
      const bins = allocations.map((allocation) => ({
        productId: allocation.productId,
        locationId: allocation.locationId,
      }));
      const before = await readBalances(tx, bins);
      const closedAt = new Date();
      const shipped: ShippedAllocation[] = [];
      for (const allocation of [...allocations].sort(compareAllocationRows)) {
        const movement = await tx.stockMovement.create({
          data: {
            productId: allocation.productId,
            locationId: allocation.locationId,
            type: 'ISSUE',
            quantityDelta: allocation.quantity.negated(),
            createdByUserId: actor.userId,
            idempotencyKey: `ship:${allocation.id}`,
            stockAllocationId: allocation.id,
          },
        });
        await tx.stockBalance.update({
          where: {
            productId_locationId: {
              productId: allocation.productId,
              locationId: allocation.locationId,
            },
          },
          data: {
            onHand: { decrement: allocation.quantity },
            reserved: { decrement: allocation.quantity },
          },
        });
        await tx.stockAllocation.update({
          where: { id: allocation.id },
          data: { status: 'CONSUMED', closedAt },
        });
        shipped.push({
          ...mapAllocation(allocation),
          status: 'CONSUMED',
          movementId: movement.id,
        });
      }
      const updated = await tx.salesOrder.update({
        where: { id },
        data: { status: 'SHIPPED' },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      const snapshot = salesOrderShippedSnapshot();
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['salesOrder.ship'],
        entityId: id,
        before: snapshot.before,
        after: snapshot.after,
        metadata: buildStockEffects(
          before,
          await readBalances(tx, bins),
          shipped.map((allocation) => allocation.movementId),
        ),
      });
      return { ...mapOrder(updated), allocations: shipped };
    });
  }

  async allocateIfConfirmed(
    id: string,
    actor: AuditActor,
  ): Promise<AllocateResult | null> {
    return this.prisma.$transaction(async (tx) => {
      const status = await lockStatus(tx, id);
      if (status !== 'CONFIRMED') {
        return null;
      }
      const order = await tx.salesOrder.findUnique({
        where: { id },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      if (!order) {
        return null;
      }
      const productIds = order.lines.map((line) => line.productId);
      const products = await lockProductsForShare(tx, productIds);
      const activeIds = new Set(
        products
          .filter((product) => product.isActive)
          .map((product) => product.id),
      );
      if (productIds.some((productId) => !activeIds.has(productId))) {
        return { ok: false, reason: 'product_inactive' };
      }

      // Lock balances by (product_id, location_id) and share-lock the bins in
      // the same statement. A bin deactivated while this waits drops out,
      // because PostgreSQL re-checks l.is_active after the wait.
      const locked = await tx.$queryRaw<LockedBalance[]>`
        SELECT sb.product_id, sb.location_id, sb.on_hand, sb.reserved, l.code
        FROM stock_balances sb
        JOIN locations l ON l.id = sb.location_id
        WHERE sb.product_id IN (${Prisma.join(productIds)})
          AND l.warehouse_id = ${order.warehouseId}
          AND l.is_active = TRUE
        ORDER BY sb.product_id, sb.location_id
        FOR UPDATE OF sb FOR SHARE OF l
      `;
      const plan = planAllocation(
        order.lines.map((line) => ({
          salesOrderLineId: line.id,
          lineNumber: line.lineNumber,
          productId: line.productId,
          orderedQty: line.orderedQty.toFixed(4),
        })),
        locked.map((row) => ({
          productId: row.product_id,
          locationId: row.location_id,
          locationCode: row.code,
          available: availableQuantity(
            row.on_hand.toFixed(4),
            row.reserved.toFixed(4),
          ),
        })),
      );
      if (!plan.ok) {
        return { ok: false, reason: 'insufficient' };
      }

      const bins = plan.allocations.map((allocation) => ({
        productId: allocation.productId,
        locationId: allocation.locationId,
      }));
      const before = await readBalances(tx, bins);
      await tx.stockAllocation.createMany({
        data: plan.allocations.map((allocation) => ({
          salesOrderId: id,
          salesOrderLineId: allocation.salesOrderLineId,
          productId: allocation.productId,
          locationId: allocation.locationId,
          quantity: new Prisma.Decimal(allocation.quantity),
          status: 'ACTIVE',
          createdByUserId: actor.userId,
        })),
      });
      for (const allocation of plan.allocations) {
        await tx.stockBalance.update({
          where: {
            productId_locationId: {
              productId: allocation.productId,
              locationId: allocation.locationId,
            },
          },
          data: {
            reserved: { increment: new Prisma.Decimal(allocation.quantity) },
          },
        });
      }
      const updated = await tx.salesOrder.update({
        where: { id },
        data: { status: 'ALLOCATED' },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      const snapshot = salesOrderAllocatedSnapshot();
      await writeAudit(tx, {
        actor,
        ...AUDITED_WRITES['salesOrder.allocate'],
        entityId: id,
        before: snapshot.before,
        after: snapshot.after,
        metadata: buildStockEffects(before, await readBalances(tx, bins), []),
      });
      return {
        ok: true,
        order: {
          ...mapOrder(updated),
          allocations: await loadAllocations(tx, id),
        },
      };
    });
  }

  async findPickList(id: string): Promise<PickList | null> {
    const order = await this.prisma.salesOrder.findUnique({ where: { id } });
    if (!order) {
      return null;
    }
    if (order.status !== 'ALLOCATED' && order.status !== 'PICKED') {
      return { salesOrderId: order.id, status: order.status, items: [] };
    }
    const rows = await this.prisma.stockAllocation.findMany({
      where: { salesOrderId: id, status: 'ACTIVE' },
      include: { product: true, location: true, salesOrderLine: true },
    });
    const items = rows.sort(comparePickRows).map((row): PickListItem => ({
      allocationId: row.id,
      lineNumber: row.salesOrderLine.lineNumber,
      productId: row.productId,
      sku: row.product.sku,
      locationId: row.locationId,
      locationCode: row.location.code,
      quantity: row.quantity.toFixed(4),
    }));
    return { salesOrderId: order.id, status: order.status, items };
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
    const snapshot = salesOrderCreatedSnapshot({
      number: order.number,
      customerId: order.customerId,
      warehouseId: order.warehouseId,
      status: order.status,
      requestedShipAt: order.requestedShipAt,
      lineCount: order.lines.length,
    });
    await writeAudit(tx, {
      actor: input.actor,
      ...AUDITED_WRITES['salesOrder.create'],
      entityId: order.id,
      before: snapshot.before,
      after: snapshot.after,
    });
    return { ok: true, replayed: false, order };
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

type LockedBalance = {
  product_id: string;
  location_id: string;
  on_hand: Prisma.Decimal;
  reserved: Prisma.Decimal;
  code: string;
};

type AllocationWithPlace = Prisma.StockAllocationGetPayload<{
  include: { location: true; salesOrderLine: true };
}>;

async function loadAllocations(
  tx: Prisma.TransactionClient,
  salesOrderId: string,
): Promise<SalesOrderAllocation[]> {
  const rows = await tx.stockAllocation.findMany({
    where: { salesOrderId },
    include: { location: true, salesOrderLine: true },
  });
  return rows.sort(compareAllocationRows).map(mapAllocation);
}

function mapAllocation(row: AllocationWithPlace): SalesOrderAllocation {
  return {
    id: row.id,
    salesOrderLineId: row.salesOrderLineId,
    lineNumber: row.salesOrderLine.lineNumber,
    productId: row.productId,
    locationId: row.locationId,
    locationCode: row.location.code,
    quantity: row.quantity.toFixed(4),
    status: row.status,
  };
}

function compareAllocationRows(
  left: AllocationWithPlace,
  right: AllocationWithPlace,
): number {
  if (left.salesOrderLine.lineNumber !== right.salesOrderLine.lineNumber) {
    return left.salesOrderLine.lineNumber - right.salesOrderLine.lineNumber;
  }
  return compareCodeThenId(
    left.location.code,
    right.location.code,
    left.locationId,
    right.locationId,
  );
}

function comparePickRows(
  left: AllocationWithPlace,
  right: AllocationWithPlace,
): number {
  const byCode = compareCodeThenId(
    left.location.code,
    right.location.code,
    left.locationId,
    right.locationId,
  );
  if (byCode !== 0) {
    return byCode;
  }
  return left.salesOrderLine.lineNumber - right.salesOrderLine.lineNumber;
}

function compareCodeThenId(
  leftCode: string,
  rightCode: string,
  leftId: string,
  rightId: string,
): number {
  if (leftCode < rightCode) {
    return -1;
  }
  if (leftCode > rightCode) {
    return 1;
  }
  if (leftId < rightId) {
    return -1;
  }
  if (leftId > rightId) {
    return 1;
  }
  return 0;
}

async function lockAllocationBalances(
  tx: Prisma.TransactionClient,
  allocations: Array<{ productId: string; locationId: string }>,
): Promise<void> {
  const keys = [
    ...new Map(
      allocations.map((allocation) => [
        `${allocation.productId}\0${allocation.locationId}`,
        {
          productId: allocation.productId,
          locationId: allocation.locationId,
        },
      ]),
    ).values(),
  ].sort((left, right) => {
    if (left.productId === right.productId) {
      return left.locationId < right.locationId ? -1 : 1;
    }
    return left.productId < right.productId ? -1 : 1;
  });
  if (keys.length === 0) {
    return;
  }
  const tuples = Prisma.join(
    keys.map((key) => Prisma.sql`(${key.productId}, ${key.locationId})`),
  );
  await tx.$queryRaw`
    SELECT product_id, location_id
    FROM stock_balances
    WHERE (product_id, location_id) IN (${tuples})
    ORDER BY product_id, location_id
    FOR UPDATE
  `;
}

async function releaseActiveAllocations(
  tx: Prisma.TransactionClient,
  salesOrderId: string,
): Promise<StockEffects | null> {
  const allocations = await tx.stockAllocation.findMany({
    where: { salesOrderId, status: 'ACTIVE' },
  });
  if (allocations.length === 0) {
    return null;
  }
  await lockAllocationBalances(tx, allocations);
  const bins = allocations.map((allocation) => ({
    productId: allocation.productId,
    locationId: allocation.locationId,
  }));
  const before = await readBalances(tx, bins);
  const closedAt = new Date();
  for (const allocation of allocations) {
    await tx.stockBalance.update({
      where: {
        productId_locationId: {
          productId: allocation.productId,
          locationId: allocation.locationId,
        },
      },
      data: { reserved: { decrement: allocation.quantity } },
    });
    await tx.stockAllocation.update({
      where: { id: allocation.id },
      data: { status: 'RELEASED', closedAt },
    });
  }
  return buildStockEffects(before, await readBalances(tx, bins), []);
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
