import {
  buildHttpCorsOptions,
  buildSocketIoCorsOptions,
  corsOriginDelegate,
  normalizeOrigin,
  parseCorsOrigins,
} from './cors.config';

describe('cors.config', () => {
  const KEYS = ['FRONTEND_URL', 'NODE_ENV'] as const;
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

  const decide = (fn: ReturnType<typeof corsOriginDelegate>, origin: string | undefined) => {
    const cb = jest.fn();
    fn(origin, cb);
    return cb.mock.calls[0];
  };

  it('normalizeOrigin trims and strips trailing slashes', () => {
    expect(normalizeOrigin(' https://a.com// ')).toBe('https://a.com');
  });

  describe('parseCorsOrigins', () => {
    it('parses, normalizes, dedupes and skips blanks', () => {
      expect(parseCorsOrigins('https://a.com/, ,https://a.com,chrome-extension://abc')).toEqual([
        'https://a.com',
        'chrome-extension://abc',
      ]);
    });
    it('adds FRONTEND_URL', () => {
      env('FRONTEND_URL', ' https://f.com/ ');
      expect(parseCorsOrigins('https://a.com')).toEqual(['https://a.com', 'https://f.com']);
      expect(parseCorsOrigins(undefined)).toEqual(['https://f.com']);
    });
    it('falls back to local dashboard origins when nothing is set', () => {
      expect(parseCorsOrigins(undefined)).toContain('http://localhost:5173');
      expect(parseCorsOrigins('   ')).toHaveLength(4);
    });
    it('does not fall back when raw yields no valid entries but is non-blank', () => {
      expect(parseCorsOrigins(',')).toEqual([]);
    });
  });

  describe('corsOriginDelegate', () => {
    it('allows requests without Origin', () => {
      expect(decide(corsOriginDelegate(['https://a.com']), undefined)).toEqual([null, true]);
    });
    it('allows listed origins (normalized) and rejects others', () => {
      const fn = corsOriginDelegate(['https://a.com']);
      expect(decide(fn, 'https://a.com/')).toEqual([null, true]);
      expect(decide(fn, 'https://evil.com')).toEqual([null, false]);
    });
    it('reflects any origin for empty allowlist in non-production', () => {
      expect(decide(corsOriginDelegate([]), 'https://any.com')).toEqual([null, true]);
    });
    it('rejects any origin for empty allowlist in production', () => {
      env('NODE_ENV', 'production');
      expect(decide(corsOriginDelegate([]), 'https://any.com')).toEqual([null, false]);
    });
  });

  describe('option builders', () => {
    it('http: allowlist delegate with credentials', () => {
      const opts = buildHttpCorsOptions('https://a.com');
      expect(typeof opts.origin).toBe('function');
      expect(opts.credentials).toBe(true);
      expect(opts.methods).toContain('PATCH');
      expect(opts.allowedHeaders).toContain('Authorization');
    });
    it('http: dev open when allowlist empty in non-production (parse yields none)', () => {
      expect(buildHttpCorsOptions(',')).toMatchObject({ origin: true, credentials: true });
    });
    it('http: production empty allowlist uses delegate', () => {
      env('NODE_ENV', 'production');
      expect(typeof buildHttpCorsOptions(',').origin).toBe('function');
    });
    it('socket.io: delegate vs dev-open', () => {
      expect(typeof buildSocketIoCorsOptions('https://a.com').origin).toBe('function');
      expect(buildSocketIoCorsOptions(',')).toEqual({ origin: true, credentials: true });
    });
  });
});
