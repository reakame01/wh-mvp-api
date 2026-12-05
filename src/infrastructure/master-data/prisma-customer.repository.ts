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
  CustomerCreateInput,
  CustomerListQuery,
  CustomerRepositoryPort,
  CustomerUpdateInput,
} from '../../application/master-data/ports/customer.repository.port';
import { writeAudit } from '../audit/write-audit';
import { Customer } from '../../domain/master-data/customer';
import { PrismaService } from '../prisma/prisma.service';
import { CODE_SORT_FIELDS, parseSort } from './sort';

@Injectable()
export class PrismaCustomerRepository implements CustomerRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<Customer | null> {
    return this.prisma.customer.findUnique({ where: { id } });
  }

  findByCode(code: string): Promise<Customer | null> {
    return this.prisma.customer.findUnique({ where: { code } });
  }

  async list(
    query: CustomerListQuery,
  ): Promise<{ items: Customer[]; total: number }> {
    const where: Prisma.CustomerWhereInput = {};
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
      this.prisma.customer.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.customer.count({ where }),
    ]);
    return { items, total };
  }

  create(input: CustomerCreateInput, actor: AuditActor): Promise<Customer> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.customer.create({
        data: {
          code: input.code,
          name: input.name,
          email: input.email ?? null,
          phone: input.phone ?? null,
          address: input.address ?? null,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['customer.create'],
        actor,
        entityId: created.id,
        ...masterDataCreatedSnapshot('CUSTOMER', created),
        metadata: null,
      });
      return created;
    });
  }

  async update(
    id: string,
    input: CustomerUpdateInput,
    actor: AuditActor,
  ): Promise<Customer | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM customers WHERE id = ${id} FOR UPDATE
      `;
      const before = await tx.customer.findUnique({ where: { id } });
      if (!before) {
        return null;
      }
      const updated = await tx.customer.update({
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
        ...AUDITED_WRITES['customer.update'],
        actor,
        entityId: updated.id,
        ...masterDataPatchSnapshot(
          'CUSTOMER',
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
