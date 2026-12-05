import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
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

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const VIEWER_ID = '11111111-1111-4111-8111-111111111111';
const ENTRY_KEYS = [
  'durationMs',
  'method',
  'path',
  'requestId',
  'status',
  'userId',
];

type AccessLogEntry = {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  userId: string | null;
};

async function grantViewerStockRead(app: INestApplication<App>): Promise<void> {
  const prisma = app.get(PrismaService);
  const permission = await prisma.permission.upsert({
    where: { code: 'stock:read' },
    update: {},
    create: {
      code: 'stock:read',
      description: 'Read stock balances and movements',
    },
  });
  await prisma.rolePermission.upsert({
    where: {
      role_permissionId: {
        role: DbRole.Viewer,
        permissionId: permission.id,
      },
    },
    update: {},
    create: {
      role: DbRole.Viewer,
      permissionId: permission.id,
    },
  });
  await app.get(RolePermissionCatalog).reload();
}

describe('Request id (e2e)', () => {
  let app: INestApplication<App>;
  let viewerToken = '';
  const log = jest
    .spyOn(Logger.prototype, 'log')
    .mockImplementation(() => undefined);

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
    // CI applies migrations and does not seed, so the catalog is empty and
    // every guarded route returns 403. Grant only what this suite reads.
    await grantViewerStockRead(app);

    const secret = app
      .get(ConfigService)
      .getOrThrow<string>('JWT_ACCESS_SECRET');
    viewerToken = new JwtService({ secret }).sign({
      sub: VIEWER_ID,
      email: 'viewer@warehouse.local',
      role: Role.Viewer,
      typ: 'access',
    });
    log.mockClear();
  });

  afterEach(() => {
    log.mockClear();
  });

  afterAll(async () => {
    log.mockRestore();
    await app.close();
  });

  function accessLogs(): AccessLogEntry[] {
    const entries: AccessLogEntry[] = [];
    for (const call of log.mock.calls) {
      const message: unknown = call[0];
      if (typeof message === 'string' && message.startsWith('{')) {
        entries.push(JSON.parse(message) as AccessLogEntry);
      }
    }
    return entries;
  }

  function expectSingleLog(
    requestId: string,
    expected: Partial<AccessLogEntry>,
  ): AccessLogEntry {
    const entries = accessLogs();
    expect(entries).toHaveLength(1);
    expect(Object.keys(entries[0]).sort()).toEqual(ENTRY_KEYS);
    expect(entries[0].requestId).toBe(requestId);
    expect(entries[0]).toMatchObject(expected);
    expect(entries[0].durationMs).toBeGreaterThanOrEqual(0);
    return entries[0];
  }

  it('echoes a valid X-Request-Id', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('X-Request-Id', 'order-sync.2026-12-05_01')
      .expect(200);

    expect(response.headers['x-request-id']).toBe('order-sync.2026-12-05_01');
    expectSingleLog('order-sync.2026-12-05_01', {
      method: 'GET',
      path: '/health',
      status: 200,
      userId: null,
    });
  });

  it('generates a uuid when the header is missing or rejected', async () => {
    const missing = await request(app.getHttpServer())
      .get('/health')
      .expect(200);
    expect(missing.headers['x-request-id']).toMatch(UUID_V4);

    log.mockClear();
    const rejected = await request(app.getHttpServer())
      .get('/health')
      .set('X-Request-Id', 'bad id')
      .expect(200);
    expect(rejected.headers['x-request-id']).toMatch(UUID_V4);
    expect(rejected.headers['x-request-id']).not.toBe('bad id');
  });

  it('logs a successful read with the viewer id', async () => {
    const response = await request(app.getHttpServer())
      .get('/stock/balances')
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(200);

    expectSingleLog(response.headers['x-request-id'], {
      method: 'GET',
      path: '/stock/balances',
      status: 200,
      userId: VIEWER_ID,
    });
  });

  it('logs 401 with a null user when there is no token', async () => {
    const response = await request(app.getHttpServer())
      .get('/stock/balances')
      .expect(401);

    expect(response.headers['x-request-id']).toMatch(UUID_V4);
    expectSingleLog(response.headers['x-request-id'], {
      method: 'GET',
      path: '/stock/balances',
      status: 401,
      userId: null,
    });
  });

  it('logs 403 with the viewer id when the permission is missing', async () => {
    const response = await request(app.getHttpServer())
      .post('/stock/adjustments')
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(403);

    expectSingleLog(response.headers['x-request-id'], {
      method: 'POST',
      path: '/stock/adjustments',
      status: 403,
      userId: VIEWER_ID,
    });
  });

  it('logs 404 for an unknown route', async () => {
    const response = await request(app.getHttpServer())
      .get('/no-such-route')
      .expect(404);

    expect(response.headers['x-request-id']).toMatch(UUID_V4);
    expectSingleLog(response.headers['x-request-id'], {
      method: 'GET',
      path: '/no-such-route',
      status: 404,
      userId: null,
    });
  });

  it('keeps the query string and the token out of the log', async () => {
    const response = await request(app.getHttpServer())
      .get('/stock/balances')
      .query({ token: 'abc' })
      .set('Authorization', `Bearer ${viewerToken}`)
      .expect(400);

    const line = JSON.stringify(accessLogs());
    expect(line).not.toContain('abc');
    expect(line).not.toContain('Bearer');
    expect(line.toLowerCase()).not.toContain('authorization');
    expect(line).not.toContain(viewerToken);
    expectSingleLog(response.headers['x-request-id'], {
      path: '/stock/balances',
      status: 400,
    });
  });
});
