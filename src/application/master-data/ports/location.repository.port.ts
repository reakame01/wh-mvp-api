import type { AuditActor } from '../../audit/audit-entry';
import { Location } from '../../../domain/master-data/location';

export const LOCATION_REPOSITORY = Symbol('LOCATION_REPOSITORY');

export type LocationListQuery = {
  page: number;
  pageSize: number;
  warehouseId?: string;
  search?: string;
  isActive?: boolean;
  sort?: string;
};

export type LocationCreateInput = {
  warehouseId: string;
  code: string;
  name: string;
  parentLocationId?: string | null;
};

export type LocationUpdateInput = {
  name?: string;
  parentLocationId?: string | null;
  isActive?: boolean;
};

export type CreateLocationResult =
  | { ok: true; location: Location }
  | {
      ok: false;
      reason: 'warehouse_not_found' | 'warehouse_inactive' | 'parent_invalid';
    };

export type UpdateLocationLockedResult =
  | { ok: true; location: Location }
  | {
      ok: false;
      reason: 'not_found' | 'warehouse_not_found' | 'warehouse_inactive';
    };

export type ReparentLocationResult =
  | { ok: true; location: Location }
  | {
      ok: false;
      reason:
        | 'not_found'
        | 'parent_invalid'
        | 'cycle'
        | 'warehouse_not_found'
        | 'warehouse_inactive';
    };

export interface LocationRepositoryPort {
  findById(id: string): Promise<Location | null>;
  findByWarehouseAndCode(
    warehouseId: string,
    code: string,
  ): Promise<Location | null>;
  list(query: LocationListQuery): Promise<{ items: Location[]; total: number }>;
  create(input: LocationCreateInput): Promise<Location>;
  update(id: string, input: LocationUpdateInput): Promise<Location>;
  parentMapForWarehouse(
    warehouseId: string,
  ): Promise<Map<string, string | null>>;
  /** Lock warehouse (and locations), re-check active, then insert. */
  createUnderActiveWarehouse(
    input: LocationCreateInput,
    actor: AuditActor,
  ): Promise<CreateLocationResult>;
  /**
   * Lock warehouse, then the location row, re-check active, then update.
   * Throws LocationHasStockError when deactivating a bin that still has stock
   * or in-transit stock heading to it.
   */
  updateWithWarehouseLock(
    id: string,
    fields: Omit<LocationUpdateInput, 'parentLocationId'>,
    actor: AuditActor,
  ): Promise<UpdateLocationLockedResult>;
  /**
   * Lock warehouse + all locations ordered by id, validate parent/cycle, update.
   * Throws LocationHasStockError on the same deactivation rule as
   * `updateWithWarehouseLock`.
   */
  reparentWithLock(
    id: string,
    parentLocationId: string | null,
    fields: Omit<LocationUpdateInput, 'parentLocationId'> | undefined,
    actor: AuditActor,
  ): Promise<ReparentLocationResult>;
}
