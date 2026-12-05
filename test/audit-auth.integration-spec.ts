import { createHash } from 'crypto';
import { CreateUserUseCase } from '../src/application/auth/create-user.use-case';
import { LoginUseCase } from '../src/application/auth/login.use-case';
import { LogoutUseCase } from '../src/application/auth/logout.use-case';
import { RefreshUseCase } from '../src/application/auth/refresh.use-case';
import type { TokenPort } from '../src/application/auth/ports/token.port';
import type { AuditActor } from '../src/application/audit/audit-entry';
import {
  InvalidCredentialsError,
  UserInactiveError,
} from '../src/domain/auth/auth.errors';
import { Role } from '../src/domain/auth/role';
import { BcryptPasswordHasher } from '../src/infrastructure/auth/bcrypt-password.hasher';
import { PrismaLoginAuditRepository } from '../src/infrastructure/auth/prisma-login-audit.repository';
import { PrismaRefreshTokenRepository } from '../src/infrastructure/auth/prisma-refresh-token.repository';
import { PrismaUserRepository } from '../src/infrastructure/auth/prisma-user.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('audit auth (integration)', () => {
  const prisma = new PrismaService();
  const users = new PrismaUserRepository(prisma);
  const refreshTokens = new PrismaRefreshTokenRepository(prisma);
  const loginAudit = new PrismaLoginAuditRepository(prisma);
  const passwords = new BcryptPasswordHasher();
  const tokens: TokenPort = {
    signAccessToken: () => Promise.resolve('access-token'),
    verifyAccessToken: () => Promise.reject(new Error('unused')),
    generateRefreshToken: () => `refresh-${Date.now()}`,
    hashRefreshToken: (raw: string) =>
      createHash('sha256').update(raw).digest('hex'),
  };
  const createUser = new CreateUserUseCase(users, passwords);
  const login = new LoginUseCase(
    users,
    passwords,
    tokens,
    refreshTokens,
    loginAudit,
  );
  const logout = new LogoutUseCase(tokens, refreshTokens);
  const refresh = new RefreshUseCase(users, tokens, refreshTokens);

  const runId = `auth-${Date.now()}`;
  const admin: AuditActor = { userId: '', role: Role.Admin };
  const password = 'Secret123!';

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}-admin@audit-auth.test`,
        passwordHash: 'unused',
        fullName: 'Auth audit admin',
        role: 'Admin',
      },
    });
    admin.userId = user.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('audits a created user without the password', async () => {
    const created = await createUser.execute({
      actor: admin,
      email: `${runId}-staff@audit-auth.test`,
      password,
      fullName: 'Staff User',
      role: Role.Staff,
    });

    const rows = await prisma.auditLog.findMany({
      where: { entityId: created.id, action: 'USER_CREATED' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].before).toBeNull();
    expect(rows[0].after).toEqual({
      email: created.email,
      role: 'Staff',
      isActive: true,
    });
    expect(JSON.stringify(rows[0].after)).not.toContain('password');
  });

  it('audits a successful login and rolls the token back when the audit actor is missing', async () => {
    const email = `${runId}-login@audit-auth.test`;
    const user = await createUser.execute({
      actor: admin,
      email,
      password,
      fullName: 'Login User',
      role: Role.Manager,
    });
    const result = await login.execute({ email, password });
    expect(result.accessToken).toBe('access-token');

    const rows = await prisma.auditLog.findMany({
      where: { entityId: user.id, action: 'AUTH_LOGIN_SUCCEEDED' },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toEqual({});
    expect(rows[0].actorRole).toBe('Manager');

    const before = await prisma.refreshToken.count({
      where: { userId: user.id },
    });
    await expect(
      refreshTokens.createForLogin(
        {
          userId: user.id,
          tokenHash: 'orphan-hash',
          expiresAt: new Date(Date.now() + 60_000),
        },
        { userId: 'missing-actor', role: Role.Manager },
      ),
    ).rejects.toThrow();
    expect(
      await prisma.refreshToken.count({ where: { userId: user.id } }),
    ).toBe(before);
  });

  it('records the three login failure reasons and leaves validation-shaped input to the caller', async () => {
    const unknown = `${runId}-nobody@audit-auth.test`;
    await expect(
      login.execute({ email: ` ${unknown.toUpperCase()} `, password: 'x' }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    expect(await failed(unknown, 'UNKNOWN_EMAIL')).toMatchObject({
      actorUserId: null,
      entityId: null,
    });

    const inactiveEmail = `${runId}-inactive@audit-auth.test`;
    const inactive = await createUser.execute({
      actor: admin,
      email: inactiveEmail,
      password,
      fullName: 'Inactive',
      role: Role.Viewer,
    });
    await prisma.user.update({
      where: { id: inactive.id },
      data: { isActive: false },
    });
    await expect(
      login.execute({ email: inactiveEmail, password: 'wrong' }),
    ).rejects.toBeInstanceOf(UserInactiveError);
    expect(await failed(inactiveEmail, 'USER_INACTIVE')).toMatchObject({
      actorUserId: inactive.id,
      entityId: inactive.id,
    });

    const wrongEmail = `${runId}-wrong@audit-auth.test`;
    const wrong = await createUser.execute({
      actor: admin,
      email: wrongEmail,
      password,
      fullName: 'Wrong',
      role: Role.Staff,
    });
    await expect(
      login.execute({ email: wrongEmail, password: 'not-the-password' }),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    expect(await failed(wrongEmail, 'INVALID_CREDENTIALS')).toMatchObject({
      actorUserId: wrong.id,
      entityId: wrong.id,
    });
  });

  it('audits logout for one token and for every token, and refresh writes nothing', async () => {
    const email = `${runId}-out@audit-auth.test`;
    const user = await createUser.execute({
      actor: admin,
      email,
      password,
      fullName: 'Logout User',
      role: Role.Staff,
    });
    const actor: AuditActor = { userId: user.id, role: Role.Staff };
    const signedIn = await login.execute({ email, password });
    const beforeRefresh = await authCount(user.id);

    await refresh.execute({ refreshToken: signedIn.refreshToken });
    expect(await authCount(user.id)).toBe(beforeRefresh);

    const again = await login.execute({ email, password });
    await logout.execute({
      actor,
      refreshToken: again.refreshToken,
    });
    const one = await prisma.auditLog.findMany({
      where: { entityId: user.id, action: 'AUTH_LOGOUT' },
    });
    expect(one).toHaveLength(1);
    expect(one[0].metadata).toEqual({});

    await logout.execute({ actor });
    expect(
      await prisma.auditLog.count({
        where: { entityId: user.id, action: 'AUTH_LOGOUT' },
      }),
    ).toBe(2);
  });

  async function failed(email: string, reason: string) {
    const rows = await prisma.auditLog.findMany({
      where: {
        action: 'AUTH_LOGIN_FAILED',
        metadata: { equals: { email, reason } },
      },
    });
    expect(rows).toHaveLength(1);
    return rows[0];
  }

  function authCount(userId: string) {
    return prisma.auditLog.count({
      where: {
        entityId: userId,
        action: { in: ['AUTH_LOGIN_SUCCEEDED', 'AUTH_LOGOUT'] },
      },
    });
  }
});
