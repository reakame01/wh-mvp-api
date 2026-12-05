import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuditActor } from '../../application/audit/audit-entry';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import {
  definedAuditFields,
  masterDataCreatedSnapshot,
  masterDataPatchSnapshot,
} from '../../application/audit/master-data-snapshots';
import {
  CreateLocationResult,
  LocationCreateInput,
  LocationListQuery,
  LocationRepositoryPort,
  LocationUpdateInput,
  ReparentLocationResult,
  UpdateLocationLockedResult,
} from '../../application/master-data/ports/location.repository.port';
import { writeAudit } from '../audit/write-audit';
import { locationDeactivationBlock } from '../../domain/master-data/deactivation-guard';
import { wouldCreateLocationCycle } from '../../domain/master-data/location-tree';
import { Location } from '../../domain/master-data/location';
import { PrismaService } from '../prisma/prisma.service';
import { readLocationHold } from './deactivation-hold.queries';
import { CODE_SORT_FIELDS, parseSort } from './sort';

@Injectable()
export class PrismaLocationRepository implements LocationRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<Location | null> {
    return this.prisma.location.findUnique({ where: { id } });
  }

  findByWarehouseAndCode(
    warehouseId: string,
    code: string,
  ): Promise<Location | null> {
    return this.prisma.location.findUnique({
      where: { warehouseId_code: { warehouseId, code } },
    });
  }

  async list(
    query: LocationListQuery,
  ): Promise<{ items: Location[]; total: number }> {
    const where: Prisma.LocationWhereInput = {};
    if (query.warehouseId) {
      where.warehouseId = query.warehouseId;
    }
    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }
    if (query.search) {
      where.OR = [
        { code: { contains: query.search, mode: 'insensitive' } },
        { name: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const orderBy = parseSort(query.sort, CODE_SORT_FIELDS);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.location.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.location.count({ where }),
    ]);
    return { items, total };
  }

  create(input: LocationCreateInput): Promise<Location> {
    return this.prisma.location.create({
      data: {
        warehouseId: input.warehouseId,
        code: input.code,
        name: input.name,
        parentLocationId: input.parentLocationId ?? null,
      },
    });
  }

  update(id: string, input: LocationUpdateInput): Promise<Location> {
    return this.prisma.location.update({
      where: { id },
      data: {
        name: input.name,
        parentLocationId: input.parentLocationId,
        isActive: input.isActive,
      },
    });
  }

  async parentMapForWarehouse(
    warehouseId: string,
  ): Promise<Map<string, string | null>> {
    const rows = await this.prisma.location.findMany({
      where: { warehouseId },
      select: { id: true, parentLocationId: true },
    });
    return new Map(rows.map((row) => [row.id, row.parentLocationId]));
  }

  async createUnderActiveWarehouse(
    input: LocationCreateInput,
    actor: AuditActor,
  ): Promise<CreateLocationResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM warehouses WHERE id = ${input.warehouseId} FOR UPDATE
      `;
      const warehouse = await tx.warehouse.findUnique({
        where: { id: input.warehouseId },
      });
      if (!warehouse) {
        return { ok: false, reason: 'warehouse_not_found' };
      }
      if (!warehouse.isActive) {
        return { ok: false, reason: 'warehouse_inactive' };
      }

      await tx.$queryRaw`
        SELECT id FROM locations
        WHERE warehouse_id = ${input.warehouseId}
        ORDER BY id
        FOR UPDATE
      `;

      const parentLocationId = input.parentLocationId ?? null;
      if (parentLocationId) {
        const parent = await tx.location.findUnique({
          where: { id: parentLocationId },
        });
        if (
          !parent ||
          parent.warehouseId !== input.warehouseId ||
          !parent.isActive
        ) {
          return { ok: false, reason: 'parent_invalid' };
        }
      }

      const location = await tx.location.create({
        data: {
          warehouseId: input.warehouseId,
          code: input.code,
          name: input.name,
          parentLocationId,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['location.create'],
        actor,
        entityId: location.id,
        ...masterDataCreatedSnapshot('LOCATION', location),
        metadata: null,
      });
      return { ok: true, location };
    });
  }

  async updateWithWarehouseLock(
    id: string,
    fields: Omit<LocationUpdateInput, 'parentLocationId'>,
    actor: AuditActor,
  ): Promise<UpdateLocationLockedResult> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.location.findUnique({ where: { id } });
      if (!existing) {
        return { ok: false, reason: 'not_found' };
      }

      await tx.$queryRaw`
        SELECT id FROM warehouses WHERE id = ${existing.warehouseId} FOR UPDATE
      `;
      const warehouse = await tx.warehouse.findUnique({
        where: { id: existing.warehouseId },
      });
      if (!warehouse) {
        return { ok: false, reason: 'warehouse_not_found' };
      }

      const lockedRow = await lockLocation(tx, id);
      if (!lockedRow) {
        return { ok: false, reason: 'not_found' };
      }
      const locked = await tx.location.findUnique({ where: { id } });
      if (!locked) {
        return { ok: false, reason: 'not_found' };
      }
      if (fields.isActive === false && lockedRow.isActive) {
        await rejectLocationDeactivationWhenBlocked(tx, id);
      }

      const willBeActive =
        fields.isActive !== undefined ? fields.isActive : locked.isActive;
      if (willBeActive && !warehouse.isActive) {
        return { ok: false, reason: 'warehouse_inactive' };
      }

      const location = await tx.location.update({
        where: { id },
        data: {
          name: fields.name,
          isActive: fields.isActive,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['location.update'],
        actor,
        entityId: location.id,
        ...masterDataPatchSnapshot(
          'LOCATION',
          locked,
          location,
          definedAuditFields(fields),
        ),
        metadata: null,
      });
      return { ok: true, location };
    });
  }

  async reparentWithLock(
    id: string,
    parentLocationId: string | null,
    fields: Omit<LocationUpdateInput, 'parentLocationId'> | undefined,
    actor: AuditActor,
  ): Promise<ReparentLocationResult> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.location.findUnique({ where: { id } });
      if (!existing) {
        return { ok: false, reason: 'not_found' };
      }

      await tx.$queryRaw`
        SELECT id FROM warehouses WHERE id = ${existing.warehouseId} FOR UPDATE
      `;
      const warehouse = await tx.warehouse.findUnique({
        where: { id: existing.warehouseId },
      });
      if (!warehouse) {
        return { ok: false, reason: 'warehouse_not_found' };
      }

      const willBeActive =
        fields?.isActive !== undefined ? fields.isActive : existing.isActive;
      if (willBeActive && !warehouse.isActive) {
        return { ok: false, reason: 'warehouse_inactive' };
      }

      const lockedRows = await tx.$queryRaw<
        Array<{ id: string; is_active: boolean }>
      >`
        SELECT id, is_active FROM locations
        WHERE warehouse_id = ${existing.warehouseId}
        ORDER BY id
        FOR UPDATE
      `;

      const rows = await tx.location.findMany({
        where: { warehouseId: existing.warehouseId },
        select: { id: true, parentLocationId: true, isActive: true },
      });
      const parentMap = new Map(
        rows.map((row) => [row.id, row.parentLocationId]),
      );

      if (parentLocationId !== null) {
        if (parentLocationId === id) {
          return { ok: false, reason: 'cycle' };
        }
        const parent = rows.find((row) => row.id === parentLocationId);
        if (!parent || !parent.isActive) {
          return { ok: false, reason: 'parent_invalid' };
        }
        if (wouldCreateLocationCycle(id, parentLocationId, parentMap)) {
          return { ok: false, reason: 'cycle' };
        }
      }

      const before = await tx.location.findUnique({ where: { id } });
      if (!before) {
        return { ok: false, reason: 'not_found' };
      }
      const lockedSelf = lockedRows.find((row) => row.id === id);
      if (fields?.isActive === false && lockedSelf?.is_active) {
        await rejectLocationDeactivationWhenBlocked(tx, id);
      }
      const updated = await tx.location.update({
        where: { id },
        data: {
          parentLocationId,
          name: fields?.name,
          isActive: fields?.isActive,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['location.update'],
        actor,
        entityId: updated.id,
        ...masterDataPatchSnapshot('LOCATION', before, updated, {
          parentLocationId,
          ...definedAuditFields(fields ?? {}),
        }),
        metadata: null,
      });
      return { ok: true, location: updated };
    });
  }
}

async function lockLocation(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<{ isActive: boolean } | null> {
  const rows = await tx.$queryRaw<Array<{ is_active: boolean }>>`
    SELECT is_active FROM locations WHERE id = ${id} FOR UPDATE
  `;
  const row = rows[0];
  return row ? { isActive: row.is_active } : null;
}

async function rejectLocationDeactivationWhenBlocked(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<void> {
  const block = locationDeactivationBlock(await readLocationHold(tx, id));
  if (block) {
    throw block;
  }
}
