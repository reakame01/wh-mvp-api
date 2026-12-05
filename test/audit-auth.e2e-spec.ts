import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Role as DbRole } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';
import { RolePermissionCatalog } from './../src/application/auth/role-permission.catalog';
import { AppModule } from './../src/app.module';
import { BcryptPasswordHasher } from './../src/infrastructure/auth/bcrypt-password.hasher';
import { PrismaService } from './../src/infrastructure/prisma/prisma.service';
import { AuthExceptionFilter } from './../src/presentation/common/filters/auth-exception.filter';
import { ensureRolePermission } from './ensure-role-permission';

describe('Audit auth (e2e)', () => {
  let app: INestApplication<App>;
  let token = '';
  const runId = `e2e-auth-${Date.now()}`;
  const password = 'Secret123!';
  let categoryId = '';
  let activeEmail = '';
  let inactiveEmail = '';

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
    app.useGlobalFilters(new AuthExceptionFilter());
    await app.init();

    const prisma = app.get(PrismaService);
    for (const code of ['categories:write', 'audit:read']) {
      await ensureRolePermission(prisma, DbRole.Manager, code);
    }
    await app.get(RolePermissionCatalog).reload();

    const passwordHash = await new BcryptPasswordHasher().hash(password);
    const manager = await prisma.user.create({
      data: {
        email: `${runId}-manager@audit-e2e.test`,
        passwordHash,
        fullName: 'Audit e2e manager',
        role: 'Manager',
      },
    });
    activeEmail = `${runId}-active@audit-e2e.test`;
    inactiveEmail = `${runId}-inactive@audit-e2e.test`;
    await prisma.user.create({
      data: {
        email: activeEmail,
        passwordHash,
        fullName: 'Active',
        role: 'Staff',
      },
    });
    await prisma.user.create({
      data: {
        email: inactiveEmail,
        passwordHash,
        fullName: 'Inactive',
        role: 'Staff',
        isActive: false,
      },
    });
    const category = await prisma.category.create({
      data: { code: `E2E-${runId}`.slice(0, 32), name: 'Before' },
    });
    categoryId = category.id;

    const secret = app
      .get(ConfigService)
      .getOrThrow<string>('JWT_ACCESS_SECRET');
    token = new JwtService({ secret }).sign({
      sub: manager.id,
      email: manager.email,
      role: 'Manager',
      typ: 'access',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns the same 401 for every failed login and one audit row per request', async () => {
    const unknown = await login(
      `${runId}-Nobody@audit-e2e.test`,
      'wrong-password',
      `${runId}-unknown`,
    );
    const inactive = await login(
      inactiveEmail,
      'wrong-password',
      `${runId}-inactive`,
    );
    const wrong = await login(activeEmail, 'wrong-password', `${runId}-wrong`);

    expect(inactive.body).toEqual(unknown.body);
    expect(wrong.body).toEqual(unknown.body);
    expect(unknown.body).toMatchObject({
      code: 'AUTH_INVALID_CREDENTIALS',
    });
    expect(JSON.stringify(unknown.body)).not.toContain('UNKNOWN_EMAIL');

    await expectAudit(`${runId}-unknown`, 'UNKNOWN_EMAIL', null);
    await expectAudit(`${runId}-inactive`, 'USER_INACTIVE', inactiveEmail);
    await expectAudit(`${runId}-wrong`, 'INVALID_CREDENTIALS', activeEmail);
  });

  it('writes no audit row when the login body fails validation', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Request-Id', `${runId}-bad`)
      .send({ email: 'not-an-email', password: 'x' })
      .expect(400);

    const listed = await request(app.getHttpServer())
      .get('/audit-logs')
      .query({ requestId: `${runId}-bad` })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const body = listed.body as { meta: { total: number } };
    expect(body.meta.total).toBe(0);
  });

  it('stores the Manager role from the JWT on a category patch', async () => {
    await request(app.getHttpServer())
      .patch(`/categories/${categoryId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', `${runId}-patch`)
      .send({ name: 'After' })
      .expect(200);

    const listed = await request(app.getHttpServer())
      .get('/audit-logs')
      .query({ requestId: `${runId}-patch` })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const body = listed.body as {
      meta: { total: number };
      data: Array<{
        action: string;
        actor: { role: string } | null;
        before: { name?: string };
        after: { name?: string };
      }>;
    };
    expect(body.meta.total).toBe(1);
    expect(body.data[0]).toMatchObject({
      action: 'CATEGORY_UPDATED',
      actor: { role: 'Manager' },
      before: { name: 'Before' },
      after: { name: 'After' },
    });
  });

  function login(email: string, secret: string, requestId: string) {
    return request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Request-Id', requestId)
      .send({ email, password: secret })
      .expect(401);
  }

  async function expectAudit(
    requestId: string,
    reason: string,
    email: string | null,
  ) {
    const listed = await request(app.getHttpServer())
      .get('/audit-logs')
      .query({ requestId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const body = listed.body as {
      meta: { total: number };
      data: Array<{
        action: string;
        entityId: string | null;
        metadata: { reason: string; email: string };
        actor: { role: string } | null;
      }>;
    };
    expect(body.meta.total).toBe(1);
    expect(body.data[0].action).toBe('AUTH_LOGIN_FAILED');
    expect(body.data[0].metadata.reason).toBe(reason);
    if (email === null) {
      expect(body.data[0].actor).toBeNull();
      expect(body.data[0].entityId).toBeNull();
    } else {
      expect(body.data[0].metadata.email).toBe(email);
    }
  }
});
