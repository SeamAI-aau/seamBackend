import {
  buildAuthCookieOptions,
  clearAuthCookies,
  isAuthCookieCrossSite,
  setAuthCookies,
} from './auth-cookie.config';

describe('auth-cookie.config', () => {
  const KEYS = ['AUTH_COOKIE_CROSS_SITE', 'AUTH_COOKIE_DOMAIN', 'FRONTEND_URL', 'API_URL', 'NODE_ENV'] as const;
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  const env = (k: string, v: string) => ((process.env as Record<string, string>)[k] = v);

  describe('isAuthCookieCrossSite', () => {
    it('honours explicit true/1/false/0 (case-insensitive)', () => {
      env('AUTH_COOKIE_CROSS_SITE', ' TRUE ');
      expect(isAuthCookieCrossSite()).toBe(true);
      env('AUTH_COOKIE_CROSS_SITE', '1');
      expect(isAuthCookieCrossSite()).toBe(true);
      env('NODE_ENV', 'production');
      env('FRONTEND_URL', 'https://app.com');
      env('AUTH_COOKIE_CROSS_SITE', 'false');
      expect(isAuthCookieCrossSite()).toBe(false);
      env('AUTH_COOKIE_CROSS_SITE', '0');
      expect(isAuthCookieCrossSite()).toBe(false);
    });
    it('is false outside production regardless of urls', () => {
      env('FRONTEND_URL', 'https://app.com');
      expect(isAuthCookieCrossSite()).toBe(false);
    });
    it('production: false with no/local urls, true with remote frontend or api', () => {
      env('NODE_ENV', 'production');
      expect(isAuthCookieCrossSite()).toBe(false);
      env('FRONTEND_URL', 'http://localhost:8080');
      env('API_URL', 'http://127.0.0.1:3000');
      expect(isAuthCookieCrossSite()).toBe(false);
      env('FRONTEND_URL', 'https://app.com');
      expect(isAuthCookieCrossSite()).toBe(true);
      env('FRONTEND_URL', '');
      env('API_URL', 'https://api.com');
      expect(isAuthCookieCrossSite()).toBe(true);
    });
  });

  describe('buildAuthCookieOptions', () => {
    it('lax and insecure by default, no domain', () => {
      expect(buildAuthCookieOptions()).toEqual({ httpOnly: true, path: '/', secure: false, sameSite: 'lax' });
    });
    it('none+secure and domain when cross-site', () => {
      env('AUTH_COOKIE_CROSS_SITE', 'true');
      env('AUTH_COOKIE_DOMAIN', ' .x.com ');
      expect(buildAuthCookieOptions()).toEqual({
        httpOnly: true,
        path: '/',
        secure: true,
        sameSite: 'none',
        domain: '.x.com',
      });
    });
  });

  it('setAuthCookies and clearAuthCookies write both cookies', () => {
    const res = { cookie: jest.fn(), clearCookie: jest.fn() };
    setAuthCookies(res as never, { accessToken: 'a', refreshToken: 'r', accessExpiresMs: 1, refreshExpiresMs: 2 });
    expect(res.cookie).toHaveBeenCalledWith('accessToken', 'a', expect.objectContaining({ maxAge: 1, httpOnly: true }));
    expect(res.cookie).toHaveBeenCalledWith('refreshToken', 'r', expect.objectContaining({ maxAge: 2 }));
    clearAuthCookies(res as never);
    expect(res.clearCookie).toHaveBeenCalledWith('accessToken', expect.objectContaining({ path: '/' }));
    expect(res.clearCookie).toHaveBeenCalledWith('refreshToken', expect.objectContaining({ path: '/' }));
  });
});
