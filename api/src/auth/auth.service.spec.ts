import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { compare, hash } from 'bcryptjs';
import { Role } from '@prisma/client';
import { AuthService } from './auth.service';

const codeOf = (e: unknown) => ((e as { getResponse(): { code: string } }).getResponse()).code;

describe('AuthService', () => {
  const setup = (cfg: Record<string, string> = {}) => {
    const config = { BCRYPT_SALT_ROUNDS: '4', ...cfg };
    const repo = {
      findByEmail: jest.fn(),
      findById: jest.fn(),
      create: jest.fn(),
      updatePassword: jest.fn().mockResolvedValue(undefined),
      markEmailVerified: jest.fn().mockResolvedValue(undefined),
      createRefreshToken: jest.fn().mockResolvedValue(undefined),
      findRefreshTokensByUserId: jest.fn().mockResolvedValue([]),
      deleteRefreshToken: jest.fn().mockResolvedValue(undefined),
      deleteAllUserRefreshTokens: jest.fn().mockResolvedValue(undefined),
      deleteAuthTokensByUserAndType: jest.fn().mockResolvedValue(undefined),
      createAuthToken: jest.fn().mockResolvedValue(undefined),
      findValidAuthTokensByType: jest.fn().mockResolvedValue([]),
      deleteAuthTokenById: jest.fn().mockResolvedValue(undefined),
      findPostAuthRouteContext: jest.fn(),
    };
    const jwt = {
      sign: jest.fn(async (_p: unknown, o: { expiresIn: string }) => `signed-${o.expiresIn}-${Math.random()}`),
      verify: jest.fn(),
    };
    const configService = { get: jest.fn((k: string) => (config as Record<string, string>)[k]) };
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
    const mail = {
      sendEmailVerificationCode: jest.fn().mockResolvedValue(undefined),
      sendPasswordReset: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new AuthService(repo as never, jwt as never, configService as never, logger as never, mail as never);
    return { svc, repo, jwt, mail, logger };
  };

  const verifiedUser = async (over: Record<string, unknown> = {}) => ({
    id: 'u1',
    email: 'a@b.com',
    name: 'Ann',
    role: Role.DEVELOPER,
    passwordHash: await hash('secret123', 4),
    emailVerifiedAt: new Date(),
    googleId: null,
    ...over,
  });

  describe('register', () => {
    const dto = { email: ' New@B.com ', name: 'N', password: 'pw123456' } as never;

    it('creates a DEVELOPER by default, sends a verification code and returns tokens', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(null);
      s.repo.create.mockResolvedValue({ id: 'u1', email: 'new@b.com', name: 'N', role: Role.DEVELOPER });
      const res = await s.svc.register(dto);
      const created = s.repo.create.mock.calls[0][0];
      expect(created).toMatchObject({ email: 'new@b.com', name: 'N', role: Role.DEVELOPER });
      expect(created.passwordHash).not.toBe('pw123456');
      expect(await compare('pw123456', created.passwordHash)).toBe(true);
      expect(s.mail.sendEmailVerificationCode).toHaveBeenCalledWith('new@b.com', 'N', expect.stringMatching(/^\d{6}$/));
      expect(res.user).toEqual({ id: 'u1', email: 'new@b.com', name: 'N', role: Role.DEVELOPER, emailVerified: false });
      expect(res.accessToken).toBeDefined();
      expect(res.refreshToken).toBeDefined();
    });

    it('creates a SCRUM_MASTER for that registration intent', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(null);
      s.repo.create.mockResolvedValue({ id: 'u1', email: 'x', name: 'N', role: Role.SCRUM_MASTER });
      await s.svc.register({ ...(dto as object), registrationIntent: 'scrum_master' } as never);
      expect(s.repo.create.mock.calls[0][0].role).toBe(Role.SCRUM_MASTER);
    });

    it('conflicts when the email exists, with a Google-specific message for Google-only accounts', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValueOnce({ id: 'x', googleId: 'g', passwordHash: null });
      const err = await s.svc.register(dto).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse().message).toContain('Google');
      s.repo.findByEmail.mockResolvedValueOnce({ id: 'x', googleId: null, passwordHash: 'h' });
      const err2 = await s.svc.register(dto).catch((e) => e);
      expect(codeOf(err2)).toBe('EMAIL_ALREADY_EXISTS');
      expect(s.repo.create).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    const dto = { email: 'a@b.com', password: 'secret123' } as never;

    it('rejects unknown users', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(null);
      const err = await s.svc.login(dto).catch((e) => e);
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect(codeOf(err)).toBe('USER_NOT_FOUND');
    });

    it('rejects passwordless (Google) accounts and wrong passwords', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValueOnce(await verifiedUser({ passwordHash: null }));
      expect(codeOf(await s.svc.login(dto).catch((e) => e))).toBe('INVALID_CREDENTIALS');
      s.repo.findByEmail.mockResolvedValueOnce(await verifiedUser());
      expect(codeOf(await s.svc.login({ ...(dto as object), password: 'wrong' } as never).catch((e) => e))).toBe(
        'INVALID_CREDENTIALS',
      );
    });

    it('blocks unverified emails and re-sends a code', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(await verifiedUser({ emailVerifiedAt: null }));
      const err = await s.svc.login(dto).catch((e) => e);
      expect(codeOf(err)).toBe('EMAIL_NOT_VERIFIED');
      expect(s.mail.sendEmailVerificationCode).toHaveBeenCalled();
      expect(s.jwt.sign).not.toHaveBeenCalled();
    });

    it('issues tokens with parsed expiry and stores only a hash of the refresh token', async () => {
      const s = setup({ JWT_ACCESS_TOKEN_EXPIRES_IN: '30m', JWT_REFRESH_TOKEN_EXPIRES_IN: '2d' });
      s.repo.findByEmail.mockResolvedValue(await verifiedUser());
      const res = await s.svc.login(dto);
      expect(res.accessExpiresMs).toBe(30 * 60 * 1000);
      expect(res.refreshExpiresMs).toBe(2 * 24 * 60 * 60 * 1000);
      expect(s.jwt.sign).toHaveBeenCalledWith({ sub: 'u1', email: 'a@b.com', role: Role.DEVELOPER }, { expiresIn: '30m' });
      const stored = s.repo.createRefreshToken.mock.calls[0][0];
      expect(stored.userId).toBe('u1');
      expect(stored.token).not.toBe(res.refreshToken);
      expect(await compare(res.refreshToken, stored.token)).toBe(true);
    });

    it('uses 15m / 7d defaults', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(await verifiedUser());
      const res = await s.svc.login(dto);
      expect(res.accessExpiresMs).toBe(15 * 60 * 1000);
      expect(res.refreshExpiresMs).toBe(7 * 24 * 60 * 60 * 1000);
    });

    it('returns a 400 for invalid expiry config', async () => {
      const s = setup({ JWT_ACCESS_TOKEN_EXPIRES_IN: 'soon' });
      s.repo.findByEmail.mockResolvedValue(await verifiedUser());
      const err = await s.svc.login(dto).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(codeOf(err)).toBe('VALIDATION_ERROR');
    });

    it('rethrows repository errors', async () => {
      const s = setup();
      s.repo.findByEmail.mockRejectedValue(new Error('db down'));
      await expect(s.svc.login(dto)).rejects.toThrow('db down');
    });
  });

  describe('refreshToken', () => {
    const payload = { sub: 'u1', email: 'a@b.com', role: Role.DEVELOPER, iat: 1, exp: 2 };

    it('rejects tokens that fail verification', async () => {
      const s = setup();
      s.jwt.verify.mockRejectedValue(new Error('jwt expired'));
      const err = await s.svc.refreshToken('t').catch((e) => e);
      expect(err.getResponse().details.reason).toBe('verification_failed');
    });

    it('rejects tokens with no stored match', async () => {
      const s = setup();
      s.jwt.verify.mockResolvedValue(payload);
      s.repo.findRefreshTokensByUserId.mockResolvedValue([
        { userId: 'u1', token: await hash('other', 4), expiresAt: new Date(Date.now() + 1e6) },
      ]);
      const err = await s.svc.refreshToken('t').catch((e) => e);
      expect(err.getResponse().details.reason).toBe('not_found_or_expired');
    });

    it('deletes and rejects an expired stored token', async () => {
      const s = setup();
      s.jwt.verify.mockResolvedValue(payload);
      const stored = { userId: 'u1', token: await hash('t', 4), expiresAt: new Date(Date.now() - 1000) };
      s.repo.findRefreshTokensByUserId.mockResolvedValue([stored]);
      await expect(s.svc.refreshToken('t')).rejects.toBeInstanceOf(UnauthorizedException);
      expect(s.repo.deleteRefreshToken).toHaveBeenCalledWith(stored.token);
    });

    it('rotates: deletes the used token and issues a clean-payload pair', async () => {
      const s = setup();
      s.jwt.verify.mockResolvedValue(payload);
      const stored = { userId: 'u1', token: await hash('t', 4), expiresAt: new Date(Date.now() + 1e6) };
      s.repo.findRefreshTokensByUserId.mockResolvedValue([stored]);
      const res = await s.svc.refreshToken('t');
      expect(s.repo.deleteRefreshToken).toHaveBeenCalledWith(stored.token);
      expect(s.jwt.sign.mock.calls[0][0]).toEqual({ sub: 'u1', email: 'a@b.com', role: Role.DEVELOPER });
      expect(res.accessToken).toBeDefined();
    });

    it('rejects when the user has no refresh tokens', async () => {
      const s = setup();
      s.jwt.verify.mockResolvedValue(payload);
      await expect(s.svc.refreshToken('t')).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  it('logout revokes all refresh tokens', async () => {
    const s = setup();
    await s.svc.logout('u1');
    expect(s.repo.deleteAllUserRefreshTokens).toHaveBeenCalledWith('u1');
  });

  describe('verifyEmailWithCode', () => {
    it('rejects unknown email', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(null);
      expect(codeOf(await s.svc.verifyEmailWithCode('a@b.com', '123456').catch((e) => e))).toBe('INVALID_AUTH_TOKEN');
    });

    it('short-circuits for already verified users', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(await verifiedUser());
      await expect(s.svc.verifyEmailWithCode('a@b.com', '1')).resolves.toEqual({ message: 'Email is already verified' });
      expect(s.repo.findValidAuthTokensByType).not.toHaveBeenCalled();
    });

    it('verifies with a matching code and consumes it', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(await verifiedUser({ emailVerifiedAt: null }));
      s.repo.findValidAuthTokensByType.mockResolvedValue([
        { id: 'x', userId: 'other', tokenHash: await hash('999999', 4) },
        { id: 't1', userId: 'u1', tokenHash: await hash('123456', 4) },
      ]);
      await expect(s.svc.verifyEmailWithCode(' A@B.com ', '123456')).resolves.toEqual({
        message: 'Email verified successfully',
      });
      expect(s.repo.deleteAuthTokenById).toHaveBeenCalledWith('t1');
      expect(s.repo.markEmailVerified).toHaveBeenCalledWith('u1');
    });

    it("rejects wrong, blank, or another user's code", async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(await verifiedUser({ emailVerifiedAt: null }));
      s.repo.findValidAuthTokensByType.mockResolvedValue([
        { id: 't2', userId: 'someone-else', tokenHash: await hash('123456', 4) },
      ]);
      expect(codeOf(await s.svc.verifyEmailWithCode('a@b.com', '123456').catch((e) => e))).toBe('INVALID_AUTH_TOKEN');
      expect(codeOf(await s.svc.verifyEmailWithCode('a@b.com', '   ').catch((e) => e))).toBe('INVALID_AUTH_TOKEN');
      expect(s.repo.markEmailVerified).not.toHaveBeenCalled();
    });
  });

  describe('resendVerificationCode', () => {
    it('does not reveal whether an account exists', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValue(null);
      const res = await s.svc.resendVerificationCode('x@y.com');
      expect(res.message).toContain('If an account exists');
      expect(s.mail.sendEmailVerificationCode).not.toHaveBeenCalled();
    });

    it('skips verified users and sends a code to unverified ones', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValueOnce(await verifiedUser());
      await expect(s.svc.resendVerificationCode('a@b.com')).resolves.toEqual({ message: 'Email is already verified' });
      s.repo.findByEmail.mockResolvedValueOnce(await verifiedUser({ emailVerifiedAt: null }));
      await expect(s.svc.resendVerificationCode('a@b.com')).resolves.toEqual({ message: 'Verification code sent' });
      expect(s.repo.deleteAuthTokensByUserAndType).toHaveBeenCalledWith('u1', 'EMAIL_VERIFICATION');
    });
  });

  describe('forgotPassword', () => {
    it('returns the same message either way; only emails existing users', async () => {
      const s = setup();
      s.repo.findByEmail.mockResolvedValueOnce(null);
      const a = await s.svc.forgotPassword({ email: 'x@y.com' } as never);
      expect(s.mail.sendPasswordReset).not.toHaveBeenCalled();

      s.repo.findByEmail.mockResolvedValueOnce(await verifiedUser());
      const b = await s.svc.forgotPassword({ email: 'a@b.com' } as never);
      expect(a).toEqual(b);
      const raw = s.mail.sendPasswordReset.mock.calls[0][2];
      expect(raw).toMatch(/^[0-9a-f]{64}$/);
      expect(s.repo.deleteAuthTokensByUserAndType).toHaveBeenCalledWith('u1', 'PASSWORD_RESET');
      const stored = s.repo.createAuthToken.mock.calls[0][0];
      expect(stored.tokenHash).not.toBe(raw);
      expect(await compare(raw, stored.tokenHash)).toBe(true);
      expect(stored.expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60 * 1000);
    });
  });

  describe('resetPassword', () => {
    const dto = { token: 'tok', newPassword: 'newpass123' } as never;

    it('rejects invalid tokens', async () => {
      const s = setup();
      expect(codeOf(await s.svc.resetPassword(dto).catch((e) => e))).toBe('AUTH_TOKEN_EXPIRED');
      expect(s.repo.updatePassword).not.toHaveBeenCalled();
    });

    it('updates the password, revokes sessions and marks email verified', async () => {
      const s = setup();
      s.repo.findValidAuthTokensByType.mockResolvedValue([{ id: 't', userId: 'u1', tokenHash: await hash('tok', 4) }]);
      await s.svc.resetPassword(dto);
      const newHash = s.repo.updatePassword.mock.calls[0][1];
      expect(await compare('newpass123', newHash)).toBe(true);
      expect(s.repo.deleteAllUserRefreshTokens).toHaveBeenCalledWith('u1');
      expect(s.repo.markEmailVerified).toHaveBeenCalledWith('u1');
    });

    it('still succeeds if marking email verified fails', async () => {
      const s = setup();
      s.repo.findValidAuthTokensByType.mockResolvedValue([{ id: 't', userId: 'u1', tokenHash: await hash('tok', 4) }]);
      s.repo.markEmailVerified.mockRejectedValue(new Error('x'));
      await expect(s.svc.resetPassword(dto)).resolves.toMatchObject({ message: expect.stringContaining('updated') });
      expect(s.logger.warn).toHaveBeenCalled();
    });
  });

  describe('changePassword', () => {
    const dto = { currentPassword: 'secret123', newPassword: 'brandnew1' } as never;

    it('rejects unknown users and Google-only accounts', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValueOnce(null);
      expect(codeOf(await s.svc.changePassword('u1', dto).catch((e) => e))).toBe('UNAUTHORIZED');
      s.repo.findById.mockResolvedValueOnce(await verifiedUser({ passwordHash: null }));
      expect(codeOf(await s.svc.changePassword('u1', dto).catch((e) => e))).toBe('INVALID_CREDENTIALS');
    });

    it('rejects an incorrect current password', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue(await verifiedUser());
      const err = await s.svc.changePassword('u1', { ...(dto as object), currentPassword: 'nope' } as never).catch((e) => e);
      expect(codeOf(err)).toBe('INVALID_CREDENTIALS');
      expect(s.repo.updatePassword).not.toHaveBeenCalled();
    });

    it('updates the hash and revokes refresh tokens', async () => {
      const s = setup();
      s.repo.findById.mockResolvedValue(await verifiedUser());
      await s.svc.changePassword('u1', dto);
      expect(await compare('brandnew1', s.repo.updatePassword.mock.calls[0][1])).toBe(true);
      expect(s.repo.deleteAllUserRefreshTokens).toHaveBeenCalledWith('u1');
    });
  });

  describe('resolveDashboardPath', () => {
    it.each([
      [null, '/sign-in'],
      [{ role: Role.DEVELOPER, projectId: 'p1' }, '/projects'],
      [{ role: Role.SCRUM_MASTER, projectId: 'p1' }, '/projects/p1/dashboard'],
      [{ role: Role.SCRUM_MASTER, projectId: null }, '/projects'],
    ])('context %p -> %s', async (ctx, expected) => {
      const s = setup();
      s.repo.findPostAuthRouteContext.mockResolvedValue(ctx);
      await expect(s.svc.resolveDashboardPath('u1')).resolves.toBe(expected);
    });
  });
});
