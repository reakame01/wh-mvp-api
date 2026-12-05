import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, Role as DbRole } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';
import { RolePermissionCatalog } from './../src/application/auth/role-permission.catalog';
import { AppModule } from './../src/app.module';
import { Role } from './../src/domain/auth/role';
import { PrismaService } from './../src/infrastructure/prisma/prisma.service';
import { AuditExceptionFilter } from './../src/presentation/common/filters/audit-exception.filter';
import { AuthExceptionFilter } from './../src/presentation/common/filters/auth-exception.filter';

/**
 * CI migrates without seeding, so this suite grants the permissions it calls.
 * Manager already holds both codes in the permission matrix; granting another
 * role would leak into e2e files running in parallel on the same database.
 */
async function grantManagerWriteAndRead(
  app: INestApplication<App>,
): Promise<void> {
  const prisma = app.get(PrismaService);
  for (const code of ['inbound:write', 'audit:read']) {
    const permission = await prisma.permission.upsert({
      where: { code },
      update: {},
      create: { code, description: code },
    });
    await prisma.rolePermission.upsert({
      where: {
        role_permissionId: {
          role: DbRole.Manager,
          permissionId: permission.id,
        },
      },
      update: {},
      create: { role: DbRole.Manager, permissionId: permission.id },
    });
  }
  await app.get(RolePermissionCatalog).reload();
}

describe('Audit documents (e2e)', () => {
  let app: INestApplication<App>;
  let token = '';
  const runId = `e2e-doc-${Date.now()}`;
  let supplierId = '';
  let productId = '';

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
    await grantManagerWriteAndRead(app);

    const prisma = app.get(PrismaService);
    const user = await prisma.user.create({
      data: {
        email: `${runId}@audit-documents.test`,
        passwordHash: 'unused-for-audit-documents-e2e',
        fullName: 'Audit Documents E2E',
        role: 'Manager',
        isActive: true,
      },
    });
    const secret = app
      .get(ConfigService)
      .getOrThrow<string>('JWT_ACCESS_SECRET');
    token = new JwtService({ secret }).sign({
      sub: user.id,
      email: user.email,
      role: Role.Manager,
      typ: 'access',
    });
    const category = await prisma.category.create({
      data: { code: `CAT-${runId}`.slice(0, 32), name: 'E2E Audit' },
    });
    const supplier = await prisma.supplier.create({
      data: { code: `SUP-${runId}`.slice(0, 32), name: 'E2E Supplier' },
    });
    supplierId = supplier.id;
    const product = await prisma.product.create({
      data: {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'E2E Widget',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    productId = product.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('stores the JWT role and X-Request-Id on each purchase order write', async () => {
    const server = app.getHttpServer();
    const created = await request(server)
      .post('/purchase-orders')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `${runId}-create`)
      .set('X-Request-Id', `${runId}-create`)
      .send({
        supplierId,
        lines: [{ productId, orderedQty: '5.0000' }],
      })
      .expect(201);
    const order = created.body as {
      id: string;
      status: string;
      supplierId: string;
      lines: Array<{ productId: string; orderedQty: string }>;
    };

    expect(order).toMatchObject({
      status: 'DRAFT',
      supplierId,
      lines: [{ productId, orderedQty: '5.0000' }],
    });
    expect(order).not.toHaveProperty('actor');

    const submitted = await request(server)
      .post(`/purchase-orders/${order.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Request-Id', `${runId}-submit`)
      .expect(201);
    const submittedOrder = submitted.body as { id: string; status: string };

    expect(submittedOrder).toMatchObject({
      id: order.id,
      status: 'ORDERED',
    });

    const createdAudit = await request(server)
      .get('/audit-logs')
      .query({ requestId: `${runId}-create` })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const createdRows = createdAudit.body as AuditListBody;
    expect(createdRows.meta.total).toBe(1);
    expect(createdRows.data).toHaveLength(1);
    expect(createdRows.data[0]).toMatchObject({
      action: 'PURCHASE_ORDER_CREATED',
      entityType: 'PURCHASE_ORDER',
      entityId: order.id,
      requestId: `${runId}-create`,
      actor: { role: 'Manager' },
    });

    const submittedAudit = await request(server)
      .get('/audit-logs')
      .query({ requestId: `${runId}-submit` })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const submittedRows = submittedAudit.body as AuditListBody;
    expect(submittedRows.meta.total).toBe(1);
    expect(submittedRows.data).toHaveLength(1);
    expect(submittedRows.data[0]).toMatchObject({
      action: 'PURCHASE_ORDER_SUBMITTED',
      entityId: order.id,
      requestId: `${runId}-submit`,
      actor: { role: 'Manager' },
    });
  });
});

type AuditListBody = {
  data: Array<{
    action: string;
    entityType: string;
    entityId: string;
    requestId: string;
    actor: { role: string } | null;
  }>;
  meta: { total: number };
};
