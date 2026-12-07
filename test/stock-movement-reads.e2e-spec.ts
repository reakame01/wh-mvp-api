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
import { AuthExceptionFilter } from './../src/presentation/common/filters/auth-exception.filter';
import { StockExceptionFilter } from './../src/presentation/common/filters/stock-exception.filter';
import { ensureRolePermission } from './ensure-role-permission';

describe('Stock movement reads (e2e)', () => {
  let app: INestApplication<App>;
  let viewerToken = '';
  const runId = `e2e-reads-${Date.now()}`;
  let movementId = '';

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
    app.useGlobalFilters(new AuthExceptionFilter(), new StockExceptionFilter());
    await app.init();

    const prisma = app.get(PrismaService);
    await ensureRolePermission(
      prisma,
      DbRole.Viewer,
      'stock:read',
      'Read stock balances and movements',
    );
    await app.get(RolePermissionCatalog).reload();

    const secret = app
      .get(ConfigService)
      .getOrThrow<string>('JWT_ACCESS_SECRET');
    viewerToken = new JwtService({ secret }).sign({
      sub: `e2e-${runId}`,
      email: `${runId}@reads.e2e`,
      role: Role.Viewer,
      typ: 'access',
    });

    const user = await prisma.user.create({
      data: {
        email: `${runId}@reads.test`,
        passwordHash: 'unused',
        fullName: 'Reads E2E',
        role: 'Manager',
      },
    });
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`, name: 'Reads E2E' },
    });
    const warehouse = await prisma.warehouse.create({
      data: { code: `WH-${runId}`, name: 'Reads E2E' },
    });
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`,
        name: 'Reads E2E',
        categoryId: category.id,
        unit: 'ea',
        reorderPoint: '0',
      },
    });
    const location = await prisma.location.create({
      data: { warehouseId: warehouse.id, code: `BIN-${runId}`, name: 'Bin' },
    });
    movementId = (
      await prisma.stockMovement.create({
        data: {
          productId: product.id,
          locationId: location.id,
          type: 'ADJUSTMENT',
          quantityDelta: '1',
          reasonCode: 'FOUND',
          createdByUserId: user.id,
          idempotencyKey: runId,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects an unknown type, a lowercase type, and a lowercase reason', async () => {
    const server = app.getHttpServer();
    for (const query of [
      { type: 'BOGUS' },
      { type: 'adjustment' },
      { reasonCode: 'lost' },
    ]) {
      await request(server)
        .get('/stock/movements')
        .query(query)
        .set('Authorization', `Bearer ${viewerToken}`)
        .expect(400);
    }
  });

  it('accepts another movement type and lets a viewer read one movement', async () => {
    const server = app.getHttpServer();
    await request(server)
      .get('/stock/movements')
      .query({ type: 'RECEIPT' })
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);

    const found = await request(server)
      .get(`/stock/movements/${movementId}`)
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);
    expect(found.body).toMatchObject({
      id: movementId,
      type: 'ADJUSTMENT',
      countedQuantity: null,
      reversesMovementId: null,
      reversedByMovementId: null,
    });

    const listed = await request(server)
      .get('/stock/movements')
      .query({ type: 'ADJUSTMENT' })
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);
    const listedBody = listed.body as { data: Array<{ id: string }> };
    expect(listedBody.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: movementId })]),
    );
  });

  it('returns 404 for an unknown id and 401 without a token', async () => {
    const server = app.getHttpServer();
    const missing = await request(server)
      .get('/stock/movements/missing-movement')
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(404);
    expect(missing.body).toMatchObject({ code: 'STOCK_MOVEMENT_NOT_FOUND' });

    await request(server).get(`/stock/movements/${movementId}`).expect(401);
    await request(server).get('/stock/movements').expect(401);
  });
});
