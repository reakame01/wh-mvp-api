import { Inject, Injectable } from '@nestjs/common';
import type { AuditActor } from '../audit/audit-entry';
import {
  InvalidCredentialsError,
  UserInactiveError,
} from '../../domain/auth/auth.errors';
import type { LoginFailureReason } from '../../domain/auth/login-failure-reason';
import { toPublicUser } from '../../domain/auth/user';
import {
  PASSWORD_HASHER,
  type PasswordHasherPort,
} from './ports/password-hasher.port';
import {
  REFRESH_TOKEN_REPOSITORY,
  type RefreshTokenRepositoryPort,
} from './ports/refresh-token.repository.port';
import { LOGIN_AUDIT, type LoginAuditPort } from './ports/login-audit.port';
import { TOKEN_SERVICE, type TokenPort } from './ports/token.port';
import {
  USER_REPOSITORY,
  type UserRepositoryPort,
} from './ports/user.repository.port';

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type LoginInput = {
  email: string;
  password: string;
};

export type AuthTokensResult = {
  accessToken: string;
  refreshToken: string;
  user: ReturnType<typeof toPublicUser>;
};

@Injectable()
export class LoginUseCase {
  constructor(
    @Inject(USER_REPOSITORY)
    private readonly users: UserRepositoryPort,
    @Inject(PASSWORD_HASHER)
    private readonly passwords: PasswordHasherPort,
    @Inject(TOKEN_SERVICE)
    private readonly tokens: TokenPort,
    @Inject(REFRESH_TOKEN_REPOSITORY)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(LOGIN_AUDIT)
    private readonly loginAudit: LoginAuditPort,
  ) {}

  async execute(input: LoginInput): Promise<AuthTokensResult> {
    const email = input.email.trim().toLowerCase();
    const user = await this.users.findByEmail(email);
    if (!user) {
      return this.fail(null, email, 'UNKNOWN_EMAIL');
    }
    if (!user.isActive) {
      return this.fail(
        { userId: user.id, role: user.role },
        email,
        'USER_INACTIVE',
      );
    }
    const ok = await this.passwords.verify(input.password, user.passwordHash);
    if (!ok) {
      return this.fail(
        { userId: user.id, role: user.role },
        email,
        'INVALID_CREDENTIALS',
      );
    }
    const actor: AuditActor = { userId: user.id, role: user.role };
    const accessToken = await this.tokens.signAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
    });
    const refreshToken = this.tokens.generateRefreshToken();
    await this.refreshTokens.createForLogin(
      {
        userId: user.id,
        tokenHash: this.tokens.hashRefreshToken(refreshToken),
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      },
      actor,
    );
    return {
      accessToken,
      refreshToken,
      user: toPublicUser(user),
    };
  }

  private async fail(
    actor: AuditActor | null,
    email: string,
    reason: LoginFailureReason,
  ): Promise<never> {
    await this.loginAudit.recordLoginFailed({ actor, email, reason });
    if (reason === 'USER_INACTIVE') {
      throw new UserInactiveError();
    }
    throw new InvalidCredentialsError();
  }
}
