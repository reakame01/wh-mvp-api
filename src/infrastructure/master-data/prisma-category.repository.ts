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
  CategoryCreateInput,
  CategoryListQuery,
  CategoryRepositoryPort,
  CategoryUpdateInput,
  DeactivateCategoryResult,
} from '../../application/master-data/ports/category.repository.port';
import { writeAudit } from '../audit/write-audit';
import { Category } from '../../domain/master-data/category';
import { PrismaService } from '../prisma/prisma.service';
import { CODE_SORT_FIELDS, parseSort } from './sort';

@Injectable()
export class PrismaCategoryRepository implements CategoryRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { id } });
  }

  findByCode(code: string): Promise<Category | null> {
    return this.prisma.category.findUnique({ where: { code } });
  }

  async list(
    query: CategoryListQuery,
  ): Promise<{ items: Category[]; total: number }> {
    const where: Prisma.CategoryWhereInput = {};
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
      this.prisma.category.findMany({
        where,
        orderBy,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.category.count({ where }),
    ]);
    return { items, total };
  }

  create(input: CategoryCreateInput, actor: AuditActor): Promise<Category> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.category.create({
        data: {
          code: input.code,
          name: input.name,
          description: input.description ?? null,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['category.create'],
        actor,
        entityId: created.id,
        ...masterDataCreatedSnapshot('CATEGORY', created),
        metadata: null,
      });
      return created;
    });
  }

  async update(
    id: string,
    input: CategoryUpdateInput,
    actor: AuditActor,
  ): Promise<Category | null> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM categories WHERE id = ${id} FOR UPDATE
      `;
      const before = await tx.category.findUnique({ where: { id } });
      if (!before) {
        return null;
      }
      const updated = await tx.category.update({
        where: { id },
        data: {
          name: input.name,
          description: input.description,
          isActive: input.isActive,
        },
      });
      const snapshot = masterDataPatchSnapshot(
        'CATEGORY',
        before,
        updated,
        definedAuditFields(input),
      );
      await writeAudit(tx, {
        ...AUDITED_WRITES['category.update'],
        actor,
        entityId: updated.id,
        ...snapshot,
        metadata: null,
      });
      return updated;
    });
  }

  countActiveProducts(categoryId: string): Promise<number> {
    return this.prisma.product.count({
      where: { categoryId, isActive: true },
    });
  }

  async deactivateIfNoActiveProducts(
    id: string,
    fields: { name?: string; description?: string | null } | undefined,
    actor: AuditActor,
  ): Promise<DeactivateCategoryResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM categories WHERE id = ${id} FOR UPDATE
      `;
      const category = await tx.category.findUnique({ where: { id } });
      if (!category) {
        return { ok: false, reason: 'not_found' };
      }

      await tx.$queryRaw`
        SELECT id FROM products
        WHERE category_id = ${id}
        ORDER BY id
        FOR UPDATE
      `;
      const activeCount = await tx.product.count({
        where: { categoryId: id, isActive: true },
      });
      if (activeCount > 0) {
        return { ok: false, reason: 'has_active_products' };
      }

      const updated = await tx.category.update({
        where: { id },
        data: {
          isActive: false,
          name: fields?.name,
          description: fields?.description,
        },
      });
      const snapshot = masterDataPatchSnapshot('CATEGORY', category, updated, {
        isActive: false,
        ...definedAuditFields(fields ?? {}),
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['category.update'],
        actor,
        entityId: updated.id,
        ...snapshot,
        metadata: null,
      });
      return { ok: true, category: updated };
    });
  }
}
