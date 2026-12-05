import type { DashboardRawSummary } from '../../../domain/dashboard/dashboard-summary';

export const DASHBOARD_REPOSITORY = Symbol('DASHBOARD_REPOSITORY');

export interface DashboardRepositoryPort {
  /** Null when a requested warehouse does not exist. */
  readSummary(warehouseId?: string): Promise<DashboardRawSummary | null>;
}
