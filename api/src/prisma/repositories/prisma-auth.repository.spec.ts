import { PrismaAuthRepository } from './prisma-auth.repository';
import { createMockPrisma } from '../testing/mock-prisma';

describe('PrismaAuthRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaAuthRepository(service) };
  };

  it('findByEmail trims and lowercases', async () => {
    const { prisma, repo } = setup();
    await repo.findByEmail('  Foo@Bar.COM ');
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'foo@bar.com', mode: 'insensitive' } },
    });
  });

  it('findByGoogleId returns null for blank ids without querying', async () => {
    const { prisma, repo } = setup();
    await expect(repo.findByGoogleId('   ')).resolves.toBeNull();
    await expect(repo.findByGoogleId(undefined as never)).resolves.toBeNull();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    await repo.findByGoogleId(' g1 ');
    expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { googleId: 'g1' } });
  });

  it('create normalizes email and only includes optional fields when set', async () => {
    const { prisma, repo } = setup();
    await repo.create({ email: ' A@B.com ', name: 'A' } as never);
    expect(prisma.user.create).toHaveBeenCalledWith({
      data: { email: 'a@b.com', name: 'A', passwordHash: null },
    });

    const verified = new Date();
    await repo.create({
      email: 'c@d.com',
      name: 'C',
      passwordHash: 'h',
      googleId: 'g',
      emailVerifiedAt: verified,
      avatarUrl: 'url',
      role: 'DEVELOPER',
    } as never);
    expect(prisma.user.create).toHaveBeenLastCalledWith({
      data: {
        email: 'c@d.com',
        name: 'C',
        passwordHash: 'h',
        googleId: 'g',
        emailVerifiedAt: verified,
        avatarUrl: 'url',
        role: 'DEVELOPER',
      },
    });
  });

  it('updatePassword and markEmailVerified', async () => {
    const { prisma, repo } = setup();
    await repo.updatePassword('u1', 'hash');
    expect(prisma.user.update).toHaveBeenLastCalledWith({
      where: { id: 'u1' },
      data: { passwordHash: 'hash' },
    });
    await repo.markEmailVerified('u1');
    const arg = prisma.user.update.mock.calls[1][0];
    expect(arg.data.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it('updateGoogleLink only sets provided fields (avatarUrl may be empty string)', async () => {
    const { prisma, repo } = setup();
    await repo.updateGoogleLink('u1', { googleId: 'g' });
    expect(prisma.user.update).toHaveBeenLastCalledWith({
      where: { id: 'u1' },
      data: { googleId: 'g' },
    });
    await repo.updateGoogleLink('u1', { googleId: 'g', name: 'N', avatarUrl: '' });
    expect(prisma.user.update).toHaveBeenLastCalledWith({
      where: { id: 'u1' },
      data: { googleId: 'g', name: 'N', avatarUrl: '' },
    });
  });

  it('refresh token operations', async () => {
    const { prisma, repo } = setup();
    const data = { userId: 'u1', token: 't', expiresAt: new Date() };
    await repo.createRefreshToken(data);
    expect(prisma.refreshToken.create).toHaveBeenCalledWith({ data });
    await repo.findRefreshToken('t');
    expect(prisma.refreshToken.findFirst).toHaveBeenCalledWith({
      where: { token: 't' },
      select: { userId: true, expiresAt: true, token: true },
    });
    await repo.findRefreshTokensByUserId('u1');
    expect(prisma.refreshToken.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1' });
    await repo.deleteRefreshToken('t');
    expect(prisma.refreshToken.deleteMany).toHaveBeenLastCalledWith({ where: { token: 't' } });
    await repo.deleteAllUserRefreshTokens('u1');
    expect(prisma.refreshToken.deleteMany).toHaveBeenLastCalledWith({ where: { userId: 'u1' } });
  });

  it('auth token operations', async () => {
    const { prisma, repo } = setup();
    const type = 'PASSWORD_RESET' as never;
    await repo.deleteAuthTokensByUserAndType('u1', type);
    expect(prisma.userAuthToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', type } });
    const data = { userId: 'u1', tokenHash: 'h', type, expiresAt: new Date() };
    await repo.createAuthToken(data);
    expect(prisma.userAuthToken.create).toHaveBeenCalledWith({ data });
    await repo.findAuthTokensByUserAndType('u1', type);
    expect(prisma.userAuthToken.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1', type });
    await repo.findValidAuthTokensByType(type);
    const where = prisma.userAuthToken.findMany.mock.calls[1][0].where;
    expect(where.type).toBe(type);
    expect(where.expiresAt.gt).toBeInstanceOf(Date);
    await repo.deleteAuthTokenById('a1');
    expect(prisma.userAuthToken.delete).toHaveBeenCalledWith({ where: { id: 'a1' } });
  });

  describe('findPostAuthRouteContext', () => {
    it('returns null when user is missing', async () => {
      const { prisma, repo } = setup();
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(repo.findPostAuthRouteContext('u1')).resolves.toBeNull();
    });

    it('prefers owned project over membership', async () => {
      const { prisma, repo } = setup();
      prisma.user.findUnique.mockResolvedValue({
        role: 'MANAGER',
        ownedProjects: [{ id: 'own' }],
        projectMembers: [{ project: { id: 'mem' } }],
      });
      await expect(repo.findPostAuthRouteContext('u1')).resolves.toEqual({
        role: 'MANAGER',
        projectId: 'own',
      });
    });

    it('falls back to membership, then null', async () => {
      const { prisma, repo } = setup();
      prisma.user.findUnique.mockResolvedValueOnce({
        role: 'DEVELOPER',
        ownedProjects: [],
        projectMembers: [{ project: { id: 'mem' } }],
      });
      await expect(repo.findPostAuthRouteContext('u1')).resolves.toEqual({
        role: 'DEVELOPER',
        projectId: 'mem',
      });
      prisma.user.findUnique.mockResolvedValueOnce({
        role: 'DEVELOPER',
        ownedProjects: [],
        projectMembers: [],
      });
      await expect(repo.findPostAuthRouteContext('u1')).resolves.toEqual({
        role: 'DEVELOPER',
        projectId: null,
      });
    });
  });
});
