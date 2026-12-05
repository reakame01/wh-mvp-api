import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { DashboardRepositoryPort } from '../../application/dashboard/ports/dashboard.repository.port';
import {
  DASHBOARD_LIST_LIMIT,
  OPEN_PURCHASE_ORDER_STATUSES,
  OPEN_SALES_ORDER_STATUSES,
  OPEN_TRANSFER_STATUSES,
  type DashboardLowStockItem,
  type DashboardMovement,
  type DashboardRawSummary,
} from '../../domain/dashboard/dashboard-summary';
import { PrismaService } from '../prisma/prisma.service';

type CountRow = { status: string; total: number };
type LowStockRow = {
  id: string;
  sku: string;
  name: string;
  available: string;
  reorder_point: string;
  full_count: number;
};
type MovementRow = {
  id: string;
  type: string;
  quantity_delta: string;
  product_id: string;
  sku: string;
  location_id: string;
  code: string;
  created_at: Date;
};

function warehouseMatch(column: string, warehouseId?: string): Prisma.Sql {
  if (!warehouseId) {
    return Prisma.sql`TRUE`;
  }
  return Prisma.sql`${Prisma.raw(column)} = ${warehouseId}`;
}

function fourPlaces(value: string): string {
  const [whole, fraction = ''] = value.split('.');
  return `${whole}.${fraction.padEnd(4, '0').slice(0, 4)}`;
}

function statusIn(values: readonly string[]): Prisma.Sql {
  return Prisma.join(values.map((value) => Prisma.sql`${value}`));
}

function statusCounts<T extends string>(
  rows: CountRow[],
  keys: readonly T[],
): Partial<Record<T, number>> {
  const counts: Partial<Record<T, number>> = {};
  for (const row of rows) {
    if (keys.includes(row.status as T)) {
      counts[row.status as T] = Number(row.total);
    }
  }
  return counts;
}

@Injectable()
export class PrismaDashboardRepository implements DashboardRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async readSummary(warehouseId?: string): Promise<DashboardRawSummary | null> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT set_config('transaction_read_only', 'on', true)`;
        if (warehouseId) {
          const found = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "warehouses" WHERE "id" = ${warehouseId}
          `;
          if (found.length === 0) {
            return null;
          }
        }

        const [clock] = await tx.$queryRaw<
          Array<{ as_of: Date; isolation: string; read_only: string }>
        >`
          SELECT
            now() AS as_of,
            current_setting('transaction_isolation') AS isolation,
            current_setting('transaction_read_only') AS read_only
        `;
        const onHand = warehouseMatch('l.warehouse_id', warehouseId);
        const [value] = await tx.$queryRaw<
          Array<{ on_hand: string; without_cost: number }>
        >`
          SELECT
            COALESCE((
              SELECT SUM(sb.on_hand * p.standard_cost)
              FROM "stock_balances" sb
              JOIN "locations" l ON l.id = sb.location_id
              JOIN "products" p ON p.id = sb.product_id
              WHERE ${onHand}
            ), 0)::text AS on_hand,
            (
              SELECT COUNT(*)::int FROM (
                SELECT p2.id
                FROM "stock_balances" sb2
                JOIN "locations" l2 ON l2.id = sb2.location_id
                JOIN "products" p2 ON p2.id = sb2.product_id
                WHERE ${warehouseMatch('l2.warehouse_id', warehouseId)}
                  AND p2.standard_cost = 0
                GROUP BY p2.id
                HAVING SUM(sb2.on_hand) > 0
              ) free_products
            ) AS without_cost
        `;
        const [transit] = await tx.$queryRaw<Array<{ value: string }>>`
          SELECT COALESCE(SUM(stl.quantity * p.standard_cost), 0)::text AS value
          FROM "stock_transfer_lines" stl
          JOIN "stock_transfers" st ON st.id = stl.stock_transfer_id
          JOIN "products" p ON p.id = stl.product_id
          WHERE st.status = 'IN_TRANSIT'
            AND (
              ${warehouseMatch('st.from_warehouse_id', warehouseId)}
              OR ${warehouseMatch('st.to_warehouse_id', warehouseId)}
            )
        `;
        const lowRows = await tx.$queryRaw<LowStockRow[]>`
          SELECT
            stock.id,
            stock.sku,
            stock.name,
            stock.available::text AS available,
            stock.reorder_point::text AS reorder_point,
            COUNT(*) OVER () AS full_count
          FROM (
            SELECT
              p.id,
              p.sku,
              p.name,
              p.reorder_point,
              COALESCE(SUM(
                CASE WHEN l.is_active THEN sb.on_hand - sb.reserved ELSE 0 END
              ), 0) AS available
            FROM "products" p
            LEFT JOIN "stock_balances" sb ON sb.product_id = p.id
            LEFT JOIN "locations" l
              ON l.id = sb.location_id
              AND ${warehouseMatch('l.warehouse_id', warehouseId)}
            WHERE p.is_active = true AND p.reorder_point > 0
            GROUP BY p.id, p.sku, p.name, p.reorder_point
          ) stock
          WHERE stock.available <= stock.reorder_point
          ORDER BY stock.available / stock.reorder_point ASC, stock.sku ASC
          LIMIT ${DASHBOARD_LIST_LIMIT}
        `;
        const movements = await tx.$queryRaw<MovementRow[]>`
          SELECT
            sm.id,
            sm.type::text AS type,
            sm.quantity_delta::text AS quantity_delta,
            sm.product_id,
            p.sku,
            sm.location_id,
            l.code,
            sm.created_at
          FROM "stock_movements" sm
          JOIN "products" p ON p.id = sm.product_id
          JOIN "locations" l ON l.id = sm.location_id
          WHERE ${warehouseMatch('l.warehouse_id', warehouseId)}
          ORDER BY sm.created_at DESC, sm.id DESC
          LIMIT ${DASHBOARD_LIST_LIMIT}
        `;
        const purchaseOrders = await tx.$queryRaw<CountRow[]>`
          SELECT status::text AS status, COUNT(*)::int AS total
          FROM "purchase_orders"
          WHERE status::text IN (${statusIn(OPEN_PURCHASE_ORDER_STATUSES)})
          GROUP BY status
        `;
        const salesOrders = await tx.$queryRaw<CountRow[]>`
          SELECT status::text AS status, COUNT(*)::int AS total
          FROM "sales_orders"
          WHERE status::text IN (${statusIn(OPEN_SALES_ORDER_STATUSES)})
            AND ${warehouseMatch('warehouse_id', warehouseId)}
          GROUP BY status
        `;
        const transfers = await tx.$queryRaw<CountRow[]>`
          SELECT status::text AS status, COUNT(*)::int AS total
          FROM "stock_transfers"
          WHERE status::text IN (${statusIn(OPEN_TRANSFER_STATUSES)})
            AND (
              ${warehouseMatch('from_warehouse_id', warehouseId)}
              OR ${warehouseMatch('to_warehouse_id', warehouseId)}
            )
          GROUP BY status
        `;

        return {
          asOf: clock.as_of,
          warehouseId: warehouseId ?? null,
          onHandValue: value.on_hand,
          inTransitValue: transit.value,
          productsWithStockWithoutCost: Number(value.without_cost),
          lowStock: {
            count: lowRows.length === 0 ? 0 : Number(lowRows[0].full_count),
            items: lowRows.map((row): DashboardLowStockItem => ({
              productId: row.id,
              sku: row.sku,
              name: row.name,
              available: fourPlaces(row.available),
              reorderPoint: fourPlaces(row.reorder_point),
            })),
          },
          recentMovements: movements.map((row): DashboardMovement => ({
            id: row.id,
            type: row.type,
            quantityDelta: fourPlaces(row.quantity_delta),
            productId: row.product_id,
            sku: row.sku,
            locationId: row.location_id,
            locationCode: row.code,
            createdAt: row.created_at,
          })),
          openDocuments: {
            purchaseOrders: statusCounts(
              purchaseOrders,
              OPEN_PURCHASE_ORDER_STATUSES,
            ),
            salesOrders: statusCounts(salesOrders, OPEN_SALES_ORDER_STATUSES),
            transfers: statusCounts(transfers, OPEN_TRANSFER_STATUSES),
          },
          consistency: {
            isolation: clock.isolation,
            readOnly: clock.read_only,
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
