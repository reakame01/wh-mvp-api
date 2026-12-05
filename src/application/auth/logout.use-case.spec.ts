import { Role } from '../../domain/auth/role';
import { LogoutUseCase } from './logout.use-case';
import { RefreshTokenRepositoryPort } from './ports/refresh-token.repository.port';
import { TokenPort } from './ports/token.port';

describe('LogoutUseCase', () => {
  const tokens: jest.Mocked<TokenPort> = {
    signAccessToken: jest.fn(),
    verifyAccessToken: jest.fn(),
    generateRefreshToken: jest.fn(),
    hashRefreshToken: jest.fn(),
  };
  const actor = { userId: 'user-1', role: Role.Staff };
  const refreshTokens: jest.Mocked<RefreshTokenRepositoryPort> = {
    create: jest.fn(),
    createForLogin: jest.fn(),
    findByTokenHash: jest.fn(),
    revoke: jest.fn(),
    revokeAllForUser: jest.fn(),
    revokeForLogout: jest.fn(),
  };
  const useCase = new LogoutUseCase(tokens, refreshTokens);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('revokes the provided refresh token when owned by user', async () => {
    tokens.hashRefreshToken.mockReturnValue('hash');
    refreshTokens.findByTokenHash.mockResolvedValue({
      id: 'rt-1',
      userId: 'user-1',
      tokenHash: 'hash',
      expiresAt: new Date(Date.now() + 1000),
      revokedAt: null,
      replacedByTokenId: null,
    });

    await useCase.execute({ actor, refreshToken: 'raw' });

    expect(refreshTokens.revokeForLogout).toHaveBeenCalledWith({
      actor,
      tokenId: 'rt-1',
    });
  });

  it('revokes all tokens when refresh token omitted', async () => {
    await useCase.execute({ actor });

    expect(refreshTokens.revokeForLogout).toHaveBeenCalledWith({
      actor,
      tokenId: null,
    });
  });

  it('revokes every token when the refresh token belongs to someone else', async () => {
    tokens.hashRefreshToken.mockReturnValue('hash');
    refreshTokens.findByTokenHash.mockResolvedValue({
      id: 'rt-2',
      userId: 'other-user',
      tokenHash: 'hash',
      expiresAt: new Date(Date.now() + 1000),
      revokedAt: null,
      replacedByTokenId: null,
    });

    await useCase.execute({ actor, refreshToken: 'raw' });

    expect(refreshTokens.revokeForLogout).toHaveBeenCalledWith({
      actor,
      tokenId: null,
    });
  });
});
