import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AuditLogListQuery,
  AuditLogRepositoryPort,
} from '../../application/audit/ports/audit-log.repository.port';
import { AuditLogView } from '../../domain/audit/audit-log';
import { Role } from '../../domain/auth/role';
import { PrismaService } from '../prisma/prisma.service';

const actorInclude = {
  actor: { select: { id: true, email: true } },
} as const;

type AuditRow = Prisma.AuditLogGetPayload<{ include: typeof actorInclude }>;

function jsonObject(
  value: Prisma.JsonValue | null,
): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value;
}

function toView(row: AuditRow): AuditLogView {
  return {
    id: row.id,
    occurredAt: row.occurredAt,
    actor:
      row.actor && row.actorRole
        ? {
            userId: row.actor.id,
            email: row.actor.email,
            role: row.actorRole as Role,
          }
        : null,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    requestId: row.requestId,
    before: jsonObject(row.before),
    after: jsonObject(row.after),
    metadata: jsonObject(row.metadata),
  };
}

/** `occurredAt:asc` or `occurredAt:desc`. Anything else falls back to newest first. */
function parseAuditSort(
  sort: string | undefined,
): Prisma.AuditLogOrderByWithRelationInput[] {
  const fallback: Prisma.AuditLogOrderByWithRelationInput[] = [
    { occurredAt: 'desc' },
    { id: 'asc' },
  ];
  if (!sort) {
    return fallback;
  }
  const [field, direction] = sort.split(':');
  if (field !== 'occurredAt' || (direction !== 'asc' && direction !== 'desc')) {
    return fallback;
  }
  return [{ occurredAt: direction }, { id: 'asc' }];
}

function whereOf(query: AuditLogListQuery): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};
  if (query.entityType) {
    where.entityType = query.entityType;
  }
  if (query.entityId) {
    where.entityId = query.entityId;
  }
  if (query.actorUserId) {
    where.actorUserId = query.actorUserId;
  }
  if (query.action) {
    where.action = query.action;
  }
  if (query.requestId) {
    where.requestId = query.requestId;
  }
  if (query.from || query.to) {
    where.occurredAt = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lt: query.to } : {}),
    };
  }
  return where;
}

@Injectable()
export class PrismaAuditLogRepository implements AuditLogRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    query: AuditLogListQuery,
  ): Promise<{ items: AuditLogView[]; total: number }> {
    const where = whereOf(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        include: actorInclude,
        orderBy: parseAuditSort(query.sort),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items: rows.map(toView), total };
  }

  async findById(id: string): Promise<AuditLogView | null> {
    const row = await this.prisma.auditLog.findUnique({
      where: { id },
      include: actorInclude,
    });
    return row ? toView(row) : null;
  }
}
