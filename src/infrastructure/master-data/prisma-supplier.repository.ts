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
  SupplierCreateInput,
  SupplierListQuery,
  SupplierRepositoryPort,
  SupplierUpdateInput,
} from '../../application/master-data/ports/supplier.repository.port';
import { writeAudit } from '../audit/write-audit';
import { Supplier } from '../../domain/master-data/supplier';
import { PrismaService } from '../prisma/prisma.service';
import { CODE_SORT_FIELDS, parseSort } from './sort';

@Injectable()
export class PrismaSupplierRepository implements SupplierRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<Supplier | null> {
    return this.prisma.supplier.findUnique({ where: { id } });
  }

  findByCode(code: string): Promise<Supplier | null> {
    return this.prisma.supplier.findUnique({ where: { code } });
  }

  async list(
    query: SupplierListQuery,
  ): Promise<{ items: Supplier[]; total: number }> {
    const where: Prisma.SupplierWhereInput = {};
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
      this.prisma.supplier.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.supplier.count({ where }),
    ]);
    return { items, total };
  }

  create(input: SupplierCreateInput, actor: AuditActor): Promise<Supplier> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.supplier.create({
        data: {
          code: input.code,
          name: input.name,
          email: input.email ?? null,
          phone: input.phone ?? null,
          address: input.address ?? null,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['supplier.create'],
        actor,
        entityId: created.id,
        ...masterDataCreatedSnapshot('SUPPLIER', created),
        metadata: null,
      });
      return created;
    });
  }

  async update(
    id: string,
    input: SupplierUpdateInput,
    actor: AuditActor,
  ): Promise<Supplier | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM suppliers WHERE id = ${id} FOR UPDATE
      `;
      const before = await tx.supplier.findUnique({ where: { id } });
      if (!before) {
        return null;
      }
      const updated = await tx.supplier.update({
        where: { id },
        data: {
          name: input.name,
          email: input.email,
          phone: input.phone,
          address: input.address,
          isActive: input.isActive,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['supplier.update'],
        actor,
        entityId: updated.id,
        ...masterDataPatchSnapshot(
          'SUPPLIER',
          before,
          updated,
          definedAuditFields(input),
        ),
        metadata: null,
      });
      return updated;
    });
  }
}
