import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Role as DbRole } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';
import { RolePermissionCatalog } from './../src/application/auth/role-permission.catalog';
import { AppModule } from './../src/app.module';
import { Role } from './../src/domain/auth/role';
import { PrismaService } from './../src/infrastructure/prisma/prisma.service';
import { AuditExceptionFilter } from './../src/presentation/common/filters/audit-exception.filter';
import { AuthExceptionFilter } from './../src/presentation/common/filters/auth-exception.filter';

/**
 * CI migrates without seeding, so this suite grants audit:read itself.
 */
async function grantAuditRead(app: INestApplication<App>): Promise<void> {
  const prisma = app.get(PrismaService);
  const permission = await prisma.permission.upsert({
    where: { code: 'audit:read' },
    update: {},
    create: {
      code: 'audit:read',
      description: 'Read the audit log',
    },
  });
  for (const role of [DbRole.Manager, DbRole.Admin]) {
    await prisma.rolePermission.upsert({
      where: {
        role_permissionId: { role, permissionId: permission.id },
      },
      update: {},
      create: { role, permissionId: permission.id },
    });
  }
  await app.get(RolePermissionCatalog).reload();
}

function accessToken(secret: string, role: Role): string {
  return new JwtService({ secret }).sign({
    sub: `e2e-${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@audit.e2e`,
    role,
    typ: 'access',
  });
}

describe('Audit logs (e2e)', () => {
  let app: INestApplication<App>;
  let managerToken = '';
  let staffToken = '';
  let viewerToken = '';
  const runId = `e2e-aud-${Date.now()}`;
  let actorEntryId = '';
  let anonEntryId = '';
  let actorEmail = '';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new AuthExceptionFilter(), new AuditExceptionFilter());
    await app.init();
    await grantAuditRead(app);

    const secret = app
      .get(ConfigService)
      .getOrThrow<string>('JWT_ACCESS_SECRET');
    managerToken = accessToken(secret, Role.Manager);
    staffToken = accessToken(secret, Role.Staff);
    viewerToken = accessToken(secret, Role.Viewer);

    const prisma = app.get(PrismaService);
    actorEmail = `${runId}@audit.test`;
    const user = await prisma.user.create({
      data: {
        email: actorEmail,
        passwordHash: 'unused-for-audit-e2e',
        fullName: 'Audit E2E Actor',
        role: 'Manager',
        isActive: true,
      },
    });
    const actorEntry = await prisma.auditLog.create({
      data: {
        actorUserId: user.id,
        actorRole: 'Manager',
        action: 'CATEGORY_CREATED',
        entityType: 'CATEGORY',
        entityId: runId,
        after: { name: 'Widget' },
      },
    });
    const anonEntry = await prisma.auditLog.create({
      data: {
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'AUTH',
        metadata: { email: 'nobody@example.test', reason: 'UNKNOWN_EMAIL' },
      },
    });
    actorEntryId = actorEntry.id;
    anonEntryId = anonEntry.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists a manager the rows for one entity', async () => {
    const response = await request(app.getHttpServer())
      .get('/audit-logs')
      .query({ entityId: runId })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    const body = response.body as {
      data: Array<{ id: string }>;
      meta: { total: number };
    };
    expect(body.meta.total).toBe(1);
    expect(body.data.map((item) => item.id)).toEqual([actorEntryId]);
  });

  it('rejects a bad page size, an unknown action, and an unknown query field', async () => {
    const server = app.getHttpServer();
    await request(server)
      .get('/audit-logs')
      .query({ pageSize: 101 })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(400);
    await request(server)
      .get('/audit-logs')
      .query({ action: 'NOPE' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(400);
    await request(server)
      .get('/audit-logs')
      .query({ search: 'x' })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(400);
  });

  it('rejects a date range whose start is not before its end', async () => {
    const response = await request(app.getHttpServer())
      .get('/audit-logs')
      .query({
        from: '2026-12-02T00:00:00.000Z',
        to: '2026-12-02T00:00:00.000Z',
      })
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(400);

    expect(response.body).toMatchObject({ code: 'AUDIT_INVALID_FILTER' });
  });

  it('returns the actor email, a null actor, and 404 for an unknown id', async () => {
    const server = app.getHttpServer();
    const found = await request(server)
      .get(`/audit-logs/${actorEntryId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(found.body).toMatchObject({
      id: actorEntryId,
      actor: { email: actorEmail, role: 'Manager' },
    });

    const anon = await request(server)
      .get(`/audit-logs/${anonEntryId}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(anon.body).toMatchObject({ id: anonEntryId, actor: null });

    const missing = await request(server)
      .get('/audit-logs/missing-audit-log')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(404);
    expect(missing.body).toMatchObject({ code: 'AUDIT_LOG_NOT_FOUND' });
  });

  it('forbids staff and viewers and rejects a missing token', async () => {
    const server = app.getHttpServer();
    for (const token of [staffToken, viewerToken]) {
      const list = await request(server)
        .get('/audit-logs')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(list.body).toMatchObject({ code: 'AUTH_FORBIDDEN' });
      const detail = await request(server)
        .get(`/audit-logs/${actorEntryId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(detail.body).toMatchObject({ code: 'AUTH_FORBIDDEN' });
    }

    await request(server).get('/audit-logs').expect(401);
  });
});
