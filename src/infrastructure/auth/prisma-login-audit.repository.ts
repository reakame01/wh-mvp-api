import { Injectable } from '@nestjs/common';
import { AUDITED_WRITES } from '../../application/audit/audited-writes';
import {
  LoginAuditPort,
  RecordLoginFailedInput,
} from '../../application/auth/ports/login-audit.port';
import { writeAudit } from '../audit/write-audit';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PrismaLoginAuditRepository implements LoginAuditPort {
  constructor(private readonly prisma: PrismaService) {}

  async recordLoginFailed(input: RecordLoginFailedInput): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await writeAudit(tx, {
        ...AUDITED_WRITES['auth.loginFailed'],
        actor: input.actor,
        entityId: input.actor?.userId ?? null,
        before: null,
        after: null,
        metadata: { email: input.email, reason: input.reason },
      });
    });
  }
}
