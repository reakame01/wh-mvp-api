import { Injectable } from '@nestjs/common';
import type { AuditActor } from '../../application/audit/audit-entry';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import {
  CreateRefreshTokenInput,
  RefreshTokenRecord,
  RefreshTokenRepositoryPort,
} from '../../application/auth/ports/refresh-token.repository.port';
import { writeAudit } from '../audit/write-audit';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PrismaRefreshTokenRepository implements RefreshTokenRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateRefreshTokenInput): Promise<RefreshTokenRecord> {
    const row = await this.prisma.refreshToken.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      },
    });
    return this.map(row);
  }

  async createForLogin(
    input: CreateRefreshTokenInput,
    actor: AuditActor,
  ): Promise<RefreshTokenRecord> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.refreshToken.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
        },
      });
      await writeAudit(tx, {
        ...AUDITED_WRITES['auth.loginSucceeded'],
        actor,
        entityId: actor.userId,
        before: null,
        after: null,
        metadata: {},
      });
      return this.map(row);
    });
  }

  async findByTokenHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
    });
    return row ? this.map(row) : null;
  }

  async revoke(id: string, replacedByTokenId?: string): Promise<void> {
    await this.prisma.refreshToken.update({
      where: { id },
      data: {
        revokedAt: new Date(),
        replacedByTokenId: replacedByTokenId ?? null,
      },
    });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeForLogout(input: {
    actor: AuditActor;
    tokenId: string | null;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (input.tokenId) {
        await tx.refreshToken.update({
          where: { id: input.tokenId },
          data: { revokedAt: new Date() },
        });
      } else {
        await tx.refreshToken.updateMany({
          where: { userId: input.actor.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await writeAudit(tx, {
        ...AUDITED_WRITES['auth.logout'],
        actor: input.actor,
        entityId: input.actor.userId,
        before: null,
        after: null,
        metadata: {},
      });
    });
  }

  private map(row: {
    id: string;
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    revokedAt: Date | null;
    replacedByTokenId: string | null;
  }): RefreshTokenRecord {
    return {
      id: row.id,
      userId: row.userId,
      tokenHash: row.tokenHash,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      replacedByTokenId: row.replacedByTokenId,
    };
  }
}
