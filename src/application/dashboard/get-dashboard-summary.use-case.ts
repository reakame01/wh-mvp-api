import { Inject, Injectable } from '@nestjs/common';
import {
  DASHBOARD_CURRENCY,
  OPEN_PURCHASE_ORDER_STATUSES,
  OPEN_SALES_ORDER_STATUSES,
  OPEN_TRANSFER_STATUSES,
  type DashboardSummary,
} from '../../domain/dashboard/dashboard-summary';
import { roundToCents } from '../../domain/dashboard/money';
import { WarehouseNotFoundError } from '../../domain/master-data/master-data.errors';
import {
  DASHBOARD_REPOSITORY,
  type DashboardRepositoryPort,
} from './ports/dashboard.repository.port';

function fillBuckets<T extends string>(
  keys: readonly T[],
  counts: Partial<Record<T, number>>,
): Record<T, number> {
  const filled = {} as Record<T, number>;
  for (const key of keys) {
    filled[key] = counts[key] ?? 0;
  }
  return filled;
}

@Injectable()
export class GetDashboardSummaryUseCase {
  constructor(
    @Inject(DASHBOARD_REPOSITORY)
    private readonly dashboard: DashboardRepositoryPort,
  ) {}

  async execute(input: { warehouseId?: string }): Promise<DashboardSummary> {
    const raw = await this.dashboard.readSummary(input.warehouseId);
    if (!raw) {
      throw new WarehouseNotFoundError();
    }
    return {
      asOf: raw.asOf.toISOString(),
      currency: DASHBOARD_CURRENCY,
      warehouseId: raw.warehouseId,
      stockValue: {
        onHand: roundToCents(raw.onHandValue),
        inTransit: roundToCents(raw.inTransitValue),
        productsWithStockWithoutCost: raw.productsWithStockWithoutCost,
      },
      lowStock: raw.lowStock,
      recentMovements: raw.recentMovements.map((movement) => ({
        ...movement,
        createdAt: movement.createdAt.toISOString(),
      })),
      openDocuments: {
        purchaseOrders: fillBuckets(
          OPEN_PURCHASE_ORDER_STATUSES,
          raw.openDocuments.purchaseOrders,
        ),
        salesOrders: fillBuckets(
          OPEN_SALES_ORDER_STATUSES,
          raw.openDocuments.salesOrders,
        ),
        transfers: fillBuckets(
          OPEN_TRANSFER_STATUSES,
          raw.openDocuments.transfers,
        ),
      },
    };
  }
}
