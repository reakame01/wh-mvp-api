import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Role as DbRole } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';
import { RolePermissionCatalog } from '../src/application/auth/role-permission.catalog';
import { AppModule } from '../src/app.module';
import { Role } from '../src/domain/auth/role';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { AuthExceptionFilter } from '../src/presentation/common/filters/auth-exception.filter';
import { MasterDataExceptionFilter } from '../src/presentation/common/filters/master-data-exception.filter';
import { ensureRolePermission } from './ensure-role-permission';

describe('Dashboard summary (e2e)', () => {
  let app: INestApplication<App>;
  const runId = `e2e-dash-${Date.now()}`;
  const tokens = new Map<Role, string>();

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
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
    app.useGlobalFilters(
      new AuthExceptionFilter(),
      new MasterDataExceptionFilter(),
    );
    await app.init();

    const prisma = app.get(PrismaService);
    for (const role of [
      DbRole.Viewer,
      DbRole.Staff,
      DbRole.Manager,
      DbRole.Admin,
    ]) {
      await ensureRolePermission(prisma, role, 'stock:read');
    }
    await app.get(RolePermissionCatalog).reload();

    const secret = app
      .get(ConfigService)
      .getOrThrow<string>('JWT_ACCESS_SECRET');
    const jwt = new JwtService({ secret });
    for (const role of [Role.Viewer, Role.Staff, Role.Manager, Role.Admin]) {
      const user = await prisma.user.create({
        data: {
          email: `${role.toLowerCase()}-${runId}@dashboard.test`,
          passwordHash: 'unused',
          fullName: role,
          role,
          isActive: true,
        },
      });
      tokens.set(
        role,
        jwt.sign({
          sub: user.id,
          email: user.email,
          role,
          typ: 'access',
        }),
      );
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects a missing token', async () => {
    const response = await request(app.getHttpServer()).get(
      '/dashboard/summary',
    );
    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ code: 'AUTH_UNAUTHORIZED' });
  });

  it('rejects an empty warehouse id and an unknown query', async () => {
    const token = tokens.get(Role.Viewer);
    const empty = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .query({ warehouseId: '' })
      .set('Authorization', `Bearer ${token}`);
    expect(empty.status).toBe(400);

    const extra = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .query({ warehouseId: 'wh', page: '1' })
      .set('Authorization', `Bearer ${token}`);
    expect(extra.status).toBe(400);
  });

  it('returns 404 when the warehouse does not exist', async () => {
    const response = await request(app.getHttpServer())
      .get('/dashboard/summary')
      .query({ warehouseId: 'missing-warehouse' })
      .set('Authorization', `Bearer ${tokens.get(Role.Manager)}`);
    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ code: 'WAREHOUSE_NOT_FOUND' });
  });

  it('returns the summary for every role that can read stock', async () => {
    for (const role of [Role.Viewer, Role.Staff, Role.Manager, Role.Admin]) {
      const response = await request(app.getHttpServer())
        .get('/dashboard/summary')
        .set('Authorization', `Bearer ${tokens.get(role)}`);
      expect(response.status).toBe(200);
      const body = response.body as {
        currency: string;
        warehouseId: string | null;
        stockValue: { onHand: string };
        lowStock: { count: number };
        recentMovements: unknown[];
        openDocuments: {
          purchaseOrders: Record<string, number>;
          salesOrders: Record<string, number>;
          transfers: Record<string, number>;
        };
      };
      expect(body.currency).toBe('THB');
      expect(body.warehouseId).toBeNull();
      expect(typeof body.stockValue.onHand).toBe('string');
      expect(typeof body.lowStock.count).toBe('number');
      expect(Array.isArray(body.recentMovements)).toBe(true);
      for (const status of ['ORDERED', 'PARTIALLY_RECEIVED']) {
        expect(typeof body.openDocuments.purchaseOrders[status]).toBe('number');
      }
      for (const status of ['CONFIRMED', 'ALLOCATED', 'PICKED']) {
        expect(typeof body.openDocuments.salesOrders[status]).toBe('number');
      }
      for (const status of ['DRAFT', 'IN_TRANSIT']) {
        expect(typeof body.openDocuments.transfers[status]).toBe('number');
      }
    }
  });
});
