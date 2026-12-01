import { BadRequestException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthController } from './auth.controller';
import { buildAuthCookieOptions } from '../common/config/auth-cookie.config';

describe('AuthController', () => {
  const tokens = { accessToken: 'at', refreshToken: 'rt', accessExpiresMs: 1000, refreshExpiresMs: 2000 };

  const setup = (cfg: Record<string, string> = {}) => {
    const auth = {
      register: jest.fn(),
      login: jest.fn(),
      refreshToken: jest.fn(),
      logout: jest.fn().mockResolvedValue(undefined),
      verifyEmailWithCode: jest.fn().mockReturnValue('verified'),
      resendVerificationCode: jest.fn().mockReturnValue('resent'),
      forgotPassword: jest.fn().mockReturnValue('forgot'),
      resetPassword: jest.fn().mockReturnValue('reset'),
      changePassword: jest.fn().mockReturnValue('changed'),
    };
    const google = { getAuthorizationUrl: jest.fn().mockResolvedValue({ url: 'https://google', nonce: 'nonce1' }), authenticateCallback: jest.fn() };
    const config = { get: jest.fn((k: string) => cfg[k]) };
    return { ctrl: new AuthController(auth as never, google as never, config as never), auth, google };
  };
  const res = () => ({ redirect: jest.fn(), cookie: jest.fn(), clearCookie: jest.fn() });
  const user = { userId: 'u1' } as never;

  describe('googleConnect', () => {
    it.each([
      ['signup', Role.DEVELOPER, 'signup', Role.DEVELOPER],
      ['login', Role.SCRUM_MASTER, 'login', Role.SCRUM_MASTER],
      [undefined, 'ADMIN', 'login', undefined],
      ['bogus', undefined, 'login', undefined],
    ])('intent=%s role=%s', async (intent, role, eIntent, eRole) => {
      const s = setup();
      const r = res();
      await s.ctrl.googleConnect(intent as never, role as never, r as never);
      expect(s.google.getAuthorizationUrl).toHaveBeenCalledWith(eIntent, eRole);
      expect(r.redirect).toHaveBeenCalledWith('https://google');
      expect(r.cookie).toHaveBeenCalledWith(
        'google_oauth_nonce',
        'nonce1',
        expect.objectContaining({ httpOnly: true, maxAge: 600_000, sameSite: expect.any(String) }),
      );
    });
  });

  describe('googleCallback', () => {
    it('redirects with provider error to error URL', async () => {
      const s = setup({ GOOGLE_OAUTH_ERROR_REDIRECT_URL: 'http://err/x' });
      const r = res();
      await s.ctrl.googleCallback(undefined, undefined, 'access_denied', r as never);
      expect(r.redirect).toHaveBeenCalledWith('http://err/x?error=access_denied');
      expect(s.google.authenticateCallback).not.toHaveBeenCalled();
    });

    it('error URL falls back to success URL then default', async () => {
      const a = setup({ GOOGLE_OAUTH_SUCCESS_REDIRECT_URL: 'http://ok/s' });
      const r1 = res();
      await a.ctrl.googleCallback(undefined, undefined, 'e', r1 as never);
      expect(r1.redirect).toHaveBeenCalledWith('http://ok/s?error=e');
      const b = setup();
      const r2 = res();
      await b.ctrl.googleCallback(undefined, undefined, 'e', r2 as never);
      expect(r2.redirect).toHaveBeenCalledWith('http://localhost:8080/auth/google/success?error=e');
    });

    it('sets cookies and redirects to success URL, flagging new users', async () => {
      const s = setup({ GOOGLE_OAUTH_SUCCESS_REDIRECT_URL: 'http://ok/s' });
      s.google.authenticateCallback.mockResolvedValue({ ...tokens, isNewUser: true });
      const r = res();
      await s.ctrl.googleCallback('c', 'st', undefined, r as never, {
        cookies: { google_oauth_nonce: 'nonce1' },
      } as never);
      expect(r.clearCookie).toHaveBeenCalledWith('google_oauth_nonce', expect.objectContaining({ httpOnly: true }));
      expect(s.google.authenticateCallback).toHaveBeenCalledWith('c', 'st', 'nonce1');
      const base = buildAuthCookieOptions();
      expect(r.cookie).toHaveBeenCalledWith('accessToken', 'at', { ...base, maxAge: 1000 });
      expect(r.cookie).toHaveBeenCalledWith('refreshToken', 'rt', { ...base, maxAge: 2000 });
      expect(r.redirect).toHaveBeenCalledWith('http://ok/s?new=1');
    });

    it('existing user: default URL, no new flag, empty code/state default', async () => {
      const s = setup();
      s.google.authenticateCallback.mockResolvedValue({ ...tokens, isNewUser: false });
      const r = res();
      await s.ctrl.googleCallback(undefined, undefined, undefined, r as never);
      expect(s.google.authenticateCallback).toHaveBeenCalledWith('', '', undefined);
      expect(r.redirect).toHaveBeenCalledWith('http://localhost:8080/auth/google/success');
    });

    it('redirects to authentication_failed when exchange throws', async () => {
      const s = setup();
      s.google.authenticateCallback.mockRejectedValue(new Error('boom'));
      const r = res();
      await s.ctrl.googleCallback('c', 's', undefined, r as never);
      expect(r.cookie).not.toHaveBeenCalled();
      expect(r.redirect).toHaveBeenCalledWith('http://localhost:8080/auth/google/success?error=authentication_failed');
    });
  });

  it('register sets cookies and returns message and user only', async () => {
    const s = setup();
    s.auth.register.mockResolvedValue({ ...tokens, user: { id: 'u' }, message: 'ok' });
    const r = res();
    const dto = { email: 'a@b.c' } as never;
    expect(await s.ctrl.register(dto, r as never)).toEqual({ message: 'ok', user: { id: 'u' } });
    expect(s.auth.register).toHaveBeenCalledWith(dto);
    expect(r.cookie).toHaveBeenCalledTimes(2);
  });

  it('login sets cookies', async () => {
    const s = setup();
    s.auth.login.mockResolvedValue(tokens);
    const r = res();
    expect(await s.ctrl.login({ email: 'e' } as never, r as never)).toEqual({ message: 'Logged in successfully' });
    expect(r.cookie).toHaveBeenCalledWith('accessToken', 'at', expect.objectContaining({ httpOnly: true, maxAge: 1000 }));
  });

  describe('refresh', () => {
    it('prefers body token', async () => {
      const s = setup();
      s.auth.refreshToken.mockResolvedValue(tokens);
      const r = res();
      expect(await s.ctrl.refresh('body', { cookies: { refreshToken: 'ck' } } as never, r as never)).toEqual({ message: 'Tokens refreshed' });
      expect(s.auth.refreshToken).toHaveBeenCalledWith('body');
      expect(r.cookie).toHaveBeenCalledTimes(2);
    });
    it('falls back to cookie', async () => {
      const s = setup();
      s.auth.refreshToken.mockResolvedValue(tokens);
      await s.ctrl.refresh(undefined as never, { cookies: { refreshToken: 'ck' } } as never, res() as never);
      expect(s.auth.refreshToken).toHaveBeenCalledWith('ck');
    });
    it('falls back to cookie when body token is an empty string', async () => {
      const s = setup();
      s.auth.refreshToken.mockResolvedValue(tokens);
      await s.ctrl.refresh('', { cookies: { refreshToken: 'ck' } } as never, res() as never);
      expect(s.auth.refreshToken).toHaveBeenCalledWith('ck');
    });
    it('throws when no token anywhere (including no cookies object)', async () => {
      const s = setup();
      await expect(s.ctrl.refresh(undefined as never, {} as never, res() as never)).rejects.toBeInstanceOf(BadRequestException);
      expect(s.auth.refreshToken).not.toHaveBeenCalled();
    });
  });

  it('logout calls service and clears cookies', async () => {
    const s = setup();
    const r = res();
    expect(await s.ctrl.logout(user, r as never)).toEqual({ message: 'Logged out successfully' });
    expect(s.auth.logout).toHaveBeenCalledWith('u1');
    const base = buildAuthCookieOptions();
    expect(r.clearCookie).toHaveBeenCalledWith('accessToken', base);
    expect(r.clearCookie).toHaveBeenCalledWith('refreshToken', base);
  });

  it('clearSession clears cookies without service call', () => {
    const s = setup();
    const r = res();
    expect(s.ctrl.clearSession(r as never)).toEqual({ message: 'Session cleared' });
    expect(r.clearCookie).toHaveBeenCalledTimes(2);
  });

  describe('verifyEmail', () => {
    it('delegates', () => {
      const s = setup();
      expect(s.ctrl.verifyEmail({ email: 'a@b.c', code: '123456' })).toBe('verified');
      expect(s.auth.verifyEmailWithCode).toHaveBeenCalledWith('a@b.c', '123456');
    });
  });

  describe('resendVerification', () => {
    it('delegates', () => {
      const s = setup();
      expect(s.ctrl.resendVerification({ email: 'a@b.c' })).toBe('resent');
      expect(s.auth.resendVerificationCode).toHaveBeenCalledWith('a@b.c');
    });
  });

  it('forgot/reset/change password delegate', () => {
    const s = setup();
    const f = { email: 'e' } as never;
    const rp = { token: 't' } as never;
    const cp = { oldPassword: 'o' } as never;
    expect(s.ctrl.forgotPassword(f)).toBe('forgot');
    expect(s.auth.forgotPassword).toHaveBeenCalledWith(f);
    expect(s.ctrl.resetPassword(rp)).toBe('reset');
    expect(s.auth.resetPassword).toHaveBeenCalledWith(rp);
    expect(s.ctrl.changePassword(user, cp)).toBe('changed');
    expect(s.auth.changePassword).toHaveBeenCalledWith('u1', cp);
  });
});
