import { Injectable } from '@nestjs/common';
import { Role as PrismaRole } from '@prisma/client';
import type { AuditActor } from '../../application/audit/audit-entry';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import { userCreatedSnapshot } from '../../application/audit/master-data-snapshots';
import {
  CreateUserInput,
  UserRepositoryPort,
} from '../../application/auth/ports/user.repository.port';
import { writeAudit } from '../audit/write-audit';
import { Role } from '../../domain/auth/role';
import { User } from '../../domain/auth/user';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PrismaUserRepository implements UserRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findByEmail(email: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { email } });
    return row ? this.map(row) : null;
  }

  async findById(id: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row ? this.map(row) : null;
  }

  async create(input: CreateUserInput, actor: AuditActor): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.user.create({
        data: {
          email: input.email,
          passwordHash: input.passwordHash,
          fullName: input.fullName,
          role: input.role,
        },
      });
      const user = this.map(row);
      await writeAudit(tx, {
        ...AUDITED_WRITES['user.create'],
        actor,
        entityId: user.id,
        ...userCreatedSnapshot(user),
        metadata: null,
      });
      return user;
    });
  }

  private map(row: {
    id: string;
    email: string;
    passwordHash: string;
    fullName: string;
    role: PrismaRole;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  }): User {
    return {
      id: row.id,
      email: row.email,
      passwordHash: row.passwordHash,
      fullName: row.fullName,
      role: row.role as Role,
      isActive: row.isActive,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
