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
  DeactivateWarehouseResult,
  WarehouseCreateInput,
  WarehouseListQuery,
  WarehouseRepositoryPort,
  WarehouseUpdateInput,
} from '../../application/master-data/ports/warehouse.repository.port';
import { writeAudit } from '../audit/write-audit';
import { Warehouse } from '../../domain/master-data/warehouse';
import { PrismaService } from '../prisma/prisma.service';
import { CODE_SORT_FIELDS, parseSort } from './sort';

@Injectable()
export class PrismaWarehouseRepository implements WarehouseRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<Warehouse | null> {
    return this.prisma.warehouse.findUnique({ where: { id } });
  }

  findByCode(code: string): Promise<Warehouse | null> {
    return this.prisma.warehouse.findUnique({ where: { code } });
  }

  async list(
    query: WarehouseListQuery,
  ): Promise<{ items: Warehouse[]; total: number }> {
    const where: Prisma.WarehouseWhereInput = {};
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
      this.prisma.warehouse.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.warehouse.count({ where }),
    ]);
    return { items, total };
  }

  create(input: WarehouseCreateInput, actor: AuditActor): Promise<Warehouse> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.warehouse.create({
        data: {
          code: input.code,
          name: input.name,
          address: input.address ?? null,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['warehouse.create'],
        actor,
        entityId: created.id,
        ...masterDataCreatedSnapshot('WAREHOUSE', created),
        metadata: null,
      });
      return created;
    });
  }

  async update(
    id: string,
    input: WarehouseUpdateInput,
    actor: AuditActor,
  ): Promise<Warehouse | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM warehouses WHERE id = ${id} FOR UPDATE
      `;
      const before = await tx.warehouse.findUnique({ where: { id } });
      if (!before) {
        return null;
      }
      const updated = await tx.warehouse.update({
        where: { id },
        data: {
          name: input.name,
          address: input.address,
          isActive: input.isActive,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['warehouse.update'],
        actor,
        entityId: updated.id,
        ...masterDataPatchSnapshot(
          'WAREHOUSE',
          before,
          updated,
          definedAuditFields(input),
        ),
        metadata: null,
      });
      return updated;
    });
  }

  countActiveLocations(warehouseId: string): Promise<number> {
    return this.prisma.location.count({
      where: { warehouseId, isActive: true },
    });
  }

  async deactivateIfNoActiveLocations(
    id: string,
    fields: { name?: string; address?: string | null } | undefined,
    actor: AuditActor,
  ): Promise<DeactivateWarehouseResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM warehouses WHERE id = ${id} FOR UPDATE
      `;
      const warehouse = await tx.warehouse.findUnique({ where: { id } });
      if (!warehouse) {
        return { ok: false, reason: 'not_found' };
      }

      // Lock every location row (ordered) so concurrent creates/activates wait.
      await tx.$queryRaw`
        SELECT id FROM locations
        WHERE warehouse_id = ${id}
        ORDER BY id
        FOR UPDATE
      `;
      const activeCount = await tx.location.count({
        where: { warehouseId: id, isActive: true },
      });
      if (activeCount > 0) {
        return { ok: false, reason: 'has_active_locations' };
      }

      const updated = await tx.warehouse.update({
        where: { id },
        data: {
          isActive: false,
          name: fields?.name,
          address: fields?.address,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['warehouse.update'],
        actor,
        entityId: updated.id,
        ...masterDataPatchSnapshot('WAREHOUSE', warehouse, updated, {
          isActive: false,
          ...definedAuditFields(fields ?? {}),
        }),
        metadata: null,
      });
      return { ok: true, warehouse: updated };
    });
  }
}
