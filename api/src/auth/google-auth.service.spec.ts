import { ConflictException, UnauthorizedException } from '@nestjs/common';
import axios from 'axios';
import { GoogleAuthService } from './google-auth.service';
import { ErrorCode } from '../common/errors/error-codes';

jest.mock('axios');
jest.mock('bcryptjs', () => ({ hash: jest.fn().mockResolvedValue('hashed') }));
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('GoogleAuthService', () => {
  const baseConfig: Record<string, string | undefined> = {
    GOOGLE_CLIENT_ID: 'cid',
    GOOGLE_CLIENT_SECRET: 'sec',
    GOOGLE_REDIRECT_URI: 'http://cb',
  };

  const setup = (config: Record<string, string | undefined> = baseConfig) => {
    const repo = {
      findByGoogleId: jest.fn().mockResolvedValue(null),
      findByEmail: jest.fn().mockResolvedValue(null),
      updateGoogleLink: jest.fn(),
      create: jest.fn(),
      createRefreshToken: jest.fn().mockResolvedValue(undefined),
    };
    const jwt = {
      sign: jest.fn().mockResolvedValue('signed'),
      verify: jest.fn().mockResolvedValue({ purpose: 'google_auth', intent: 'signup' }),
    };
    const cfg = { get: jest.fn((k: string) => config[k]) };
    const logger = { log: jest.fn() };
    const svc = new GoogleAuthService(repo as never, jwt as never, cfg as never, logger as never);
    return { svc, repo, jwt, logger };
  };

  const mockGoogle = (profile: Record<string, unknown> = { sub: 'g1', email: 'A@B.com', name: 'Ann' }) => {
    mockedAxios.post.mockResolvedValue({ data: { access_token: 'tok' } });
    mockedAxios.get.mockResolvedValue({ data: profile });
  };

  const user = { id: 'u1', email: 'a@b.com', role: 'DEVELOPER', name: 'Ann', emailVerifiedAt: null, avatarUrl: null };

  beforeEach(() => jest.resetAllMocks());
  beforeEach(() => {
    // resetAllMocks wipes bcrypt mock implementation
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('bcryptjs').hash as jest.Mock).mockResolvedValue('hashed');
  });

  describe('getAuthorizationUrl', () => {
    it('throws when not configured', async () => {
      await expect(setup({}).svc.getAuthorizationUrl('login')).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(setup({ GOOGLE_CLIENT_ID: 'x' }).svc.getAuthorizationUrl('login')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
    it('builds url with signed state and role', async () => {
      const s = setup();
      s.jwt.sign.mockResolvedValue('state-jwt');
      const url = new URL(await s.svc.getAuthorizationUrl('signup', 'DEVELOPER' as never));
      expect(url.searchParams.get('client_id')).toBe('cid');
      expect(url.searchParams.get('state')).toBe('state-jwt');
      expect(url.searchParams.get('redirect_uri')).toBe('http://cb');
      const payload = s.jwt.sign.mock.calls[0][0];
      expect(payload).toMatchObject({ purpose: 'google_auth', intent: 'signup', role: 'DEVELOPER' });
      expect(payload.nonce).toHaveLength(32);
      expect(s.jwt.sign.mock.calls[0][1]).toEqual({ expiresIn: '10m' });
    });
    it('omits role when absent', async () => {
      const s = setup();
      await s.svc.getAuthorizationUrl('login');
      expect(s.jwt.sign.mock.calls[0][0]).not.toHaveProperty('role');
    });
  });

  describe('authenticateCallback', () => {
    it('rejects when not configured, missing code, or bad state', async () => {
      await expect(setup({}).svc.authenticateCallback('c', 's')).rejects.toBeInstanceOf(UnauthorizedException);
      const s = setup();
      await expect(s.svc.authenticateCallback('  ', 's')).rejects.toMatchObject({
        response: { code: ErrorCode.VALIDATION_ERROR },
      });
      await expect(s.svc.authenticateCallback(undefined as never, 's')).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(s.svc.authenticateCallback('c', ' ')).rejects.toMatchObject({
        response: { message: expect.stringContaining('Invalid Google sign-in state') },
      });
      await expect(s.svc.authenticateCallback('c', undefined as never)).rejects.toBeInstanceOf(UnauthorizedException);
    });
    it('rejects state with wrong purpose or failing verification', async () => {
      const s = setup();
      s.jwt.verify.mockResolvedValue({ purpose: 'access' });
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toMatchObject({
        response: { code: ErrorCode.UNAUTHORIZED },
      });
      s.jwt.verify.mockRejectedValue(new Error('expired'));
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toBeInstanceOf(UnauthorizedException);
      expect(mockedAxios.post).not.toHaveBeenCalled();
    });
    it('rejects when token exchange has no access token', async () => {
      const s = setup();
      mockedAxios.post.mockResolvedValue({ data: {} });
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toMatchObject({
        response: { message: expect.stringContaining('sign-in failed') },
      });
      mockedAxios.post.mockResolvedValue({});
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toBeInstanceOf(UnauthorizedException);
    });
    it('rejects when profile has no sub', async () => {
      const s = setup();
      mockedAxios.post.mockResolvedValue({ data: { access_token: 't' } });
      mockedAxios.get.mockResolvedValue({ data: {} });
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toMatchObject({
        response: { message: expect.stringContaining('Could not read') },
      });
    });
    it('rejects profile without email or with unverified email', async () => {
      const s = setup();
      mockGoogle({ sub: 'g1' });
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toMatchObject({
        response: { message: expect.stringContaining('did not return an email') },
      });
      mockGoogle({ sub: 'g1', email: 'a@b.com', email_verified: false });
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toMatchObject({
        response: { message: expect.stringContaining('must be verified') },
      });
    });
    it('signs in existing google-linked user and issues tokens', async () => {
      const s = setup({ ...baseConfig, JWT_ACCESS_TOKEN_EXPIRES_IN: '2h', JWT_REFRESH_TOKEN_EXPIRES_IN: '30s' });
      mockGoogle();
      s.repo.findByGoogleId.mockResolvedValue(user);
      const res = await s.svc.authenticateCallback(' code ', 's');
      expect(res).toMatchObject({
        accessToken: 'signed',
        refreshToken: 'signed',
        accessExpiresMs: 2 * 3600_000,
        refreshExpiresMs: 30_000,
        isNewUser: false,
      });
      expect(mockedAxios.post.mock.calls[0][1]).toContain('code=code');
      expect(s.repo.createRefreshToken).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'u1', token: 'hashed', expiresAt: expect.any(Date) }),
      );
      expect(s.logger.log).toHaveBeenCalled();
      expect(s.repo.findByEmail).not.toHaveBeenCalled();
    });
    it('uses default durations (15m / 7d)', async () => {
      const s = setup();
      mockGoogle();
      s.repo.findByGoogleId.mockResolvedValue(user);
      const res = await s.svc.authenticateCallback('c', 's');
      expect(res.accessExpiresMs).toBe(15 * 60_000);
      expect(res.refreshExpiresMs).toBe(7 * 86_400_000);
    });
    it('throws on invalid duration format', async () => {
      const s = setup({ ...baseConfig, JWT_ACCESS_TOKEN_EXPIRES_IN: '15x' });
      mockGoogle();
      s.repo.findByGoogleId.mockResolvedValue(user);
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toThrow('Invalid duration format');
    });
    it('links existing email account (keeps existing name, verification, falls back avatar)', async () => {
      const s = setup();
      const verified = new Date('2020-01-01');
      mockGoogle({ sub: 'g1', email: 'a@b.com', name: 'G Name' });
      s.repo.findByEmail.mockResolvedValue({ ...user, emailVerifiedAt: verified, avatarUrl: 'old', googleId: null });
      s.repo.updateGoogleLink.mockResolvedValue(user);
      const res = await s.svc.authenticateCallback('c', 's');
      expect(res.isNewUser).toBe(false);
      expect(s.repo.updateGoogleLink).toHaveBeenCalledWith('u1', {
        googleId: 'g1',
        emailVerifiedAt: verified,
        name: 'Ann',
        avatarUrl: 'old',
      });
    });
    it('links account filling name, verification and picture when absent', async () => {
      const s = setup();
      mockGoogle({ sub: 'g1', email: 'a@b.com', given_name: 'Gi', family_name: 'Fa', picture: 'pic' });
      s.repo.findByEmail.mockResolvedValue({ ...user, name: '', googleId: 'g1' });
      s.repo.updateGoogleLink.mockResolvedValue(user);
      await s.svc.authenticateCallback('c', 's');
      expect(s.repo.updateGoogleLink).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ name: 'Gi Fa', avatarUrl: 'pic', emailVerifiedAt: expect.any(Date) }),
      );
    });
    it('links with undefined avatar when none anywhere', async () => {
      const s = setup();
      mockGoogle({ sub: 'g1', email: 'a@b.com' });
      s.repo.findByEmail.mockResolvedValue({ ...user, name: '' });
      s.repo.updateGoogleLink.mockResolvedValue(user);
      await s.svc.authenticateCallback('c', 's');
      expect(s.repo.updateGoogleLink).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ name: 'a', avatarUrl: undefined }),
      );
    });
    it('conflicts when email is linked to another google account', async () => {
      const s = setup();
      mockGoogle();
      s.repo.findByEmail.mockResolvedValue({ ...user, googleId: 'other' });
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toBeInstanceOf(ConflictException);
      expect(s.repo.updateGoogleLink).not.toHaveBeenCalled();
    });
    it('rejects login intent when no account exists', async () => {
      const s = setup();
      mockGoogle();
      s.jwt.verify.mockResolvedValue({ purpose: 'google_auth', intent: 'login' });
      await expect(s.svc.authenticateCallback('c', 's')).rejects.toMatchObject({
        response: { code: ErrorCode.INVALID_CREDENTIALS },
      });
      expect(s.repo.create).not.toHaveBeenCalled();
    });
    it.each([
      ['DEVELOPER', 'DEVELOPER'],
      ['SCRUM_MASTER', 'SCRUM_MASTER'],
      ['ADMIN', 'SCRUM_MASTER'],
      [undefined, 'SCRUM_MASTER'],
    ])('creates new user on signup with role %s -> %s', async (inRole, outRole) => {
      const s = setup();
      mockGoogle({ sub: 'g1', email: ' A@B.com ', name: ' Ann ', picture: 'pic' });
      s.jwt.verify.mockResolvedValue({ purpose: 'google_auth', intent: 'signup', role: inRole });
      s.repo.create.mockResolvedValue({ ...user, role: outRole });
      const res = await s.svc.authenticateCallback('c', 's');
      expect(res.isNewUser).toBe(true);
      expect(s.repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'a@b.com',
          name: 'Ann',
          passwordHash: null,
          googleId: 'g1',
          role: outRole,
          avatarUrl: 'pic',
        }),
      );
    });
    it('creates user without picture', async () => {
      const s = setup();
      mockGoogle({ sub: 'g1', email: 'a@b.com', name: 'Ann' });
      s.repo.create.mockResolvedValue(user);
      await s.svc.authenticateCallback('c', 's');
      expect(s.repo.create).toHaveBeenCalledWith(expect.objectContaining({ avatarUrl: undefined }));
    });
  });
});
