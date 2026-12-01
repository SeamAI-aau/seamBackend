import * as fs from 'fs';
import {
  createPgPoolConfig,
  resolveDatabaseCaCertPath,
  stripSslQueryParams,
} from './pg-pool.config';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
  readFileSync: jest.fn(),
}));

const existsSync = fs.existsSync as jest.Mock;
const readFileSync = fs.readFileSync as jest.Mock;
const KEYS = [
  'DATABASE_URL',
  'DATABASE_SSL',
  'DATABASE_SSL_CA_PATH',
  'DATABASE_SSL_REJECT_UNAUTHORIZED',
  'DATABASE_POOL_SIZE',
];

describe('pg-pool.config', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    KEYS.forEach((k) => {
      saved[k] = process.env[k];
      delete process.env[k];
    });
    existsSync.mockReset().mockReturnValue(false);
    readFileSync.mockReset().mockReturnValue('PEM');
  });
  afterEach(() => {
    KEYS.forEach((k) => {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    });
  });

  describe('stripSslQueryParams', () => {
    it('removes ssl params and returns sslmode lowercased', () => {
      const r = stripSslQueryParams(
        'postgresql://u:p%40@h:5432/db?sslmode=VERIFY-FULL&sslrootcert=x&foo=bar',
      );
      expect(r.sslmode).toBe('verify-full');
      expect(r.connectionString).toBe('postgresql://u:p@@h:5432/db?foo=bar');
    });

    it('preserves postgres scheme and handles no auth/port/query', () => {
      const r = stripSslQueryParams('postgres://h/db');
      expect(r).toEqual({ connectionString: 'postgres://h/db', sslmode: undefined });
    });
  });

  describe('resolveDatabaseCaCertPath', () => {
    it('uses explicit path when it exists', () => {
      process.env.DATABASE_SSL_CA_PATH = ' /ca.pem ';
      existsSync.mockImplementation((p: string) => p === '/ca.pem');
      expect(resolveDatabaseCaCertPath()).toBe('/ca.pem');
    });

    it('falls back to candidate locations', () => {
      existsSync.mockImplementation((p: string) => p.endsWith('/certs/ca.pem'));
      expect(resolveDatabaseCaCertPath()).toMatch(/certs\/ca\.pem$/);
    });

    it('returns undefined when nothing exists', () => {
      expect(resolveDatabaseCaCertPath()).toBeUndefined();
    });
  });

  describe('createPgPoolConfig', () => {
    it('throws without DATABASE_URL', () => {
      expect(() => createPgPoolConfig()).toThrow('DATABASE_URL is required');
    });

    it('returns plain config with default pool size', () => {
      process.env.DATABASE_URL = 'postgresql://h/db';
      expect(createPgPoolConfig()).toEqual({ connectionString: 'postgresql://h/db', max: 5 });
    });

    it('honours DATABASE_POOL_SIZE', () => {
      process.env.DATABASE_URL = 'postgresql://h/db';
      process.env.DATABASE_POOL_SIZE = '12';
      expect(createPgPoolConfig().max).toBe(12);
    });

    it('no TLS for sslmode disable/allow', () => {
      process.env.DATABASE_URL = 'postgresql://h/db?sslmode=disable';
      expect(createPgPoolConfig().ssl).toBeUndefined();
      process.env.DATABASE_URL = 'postgresql://h/db?sslmode=allow';
      expect(createPgPoolConfig().ssl).toBeUndefined();
    });

    it('uses CA file when TLS and CA found', () => {
      process.env.DATABASE_URL = 'postgresql://h/db?sslmode=verify-full';
      existsSync.mockReturnValue(true);
      expect(createPgPoolConfig().ssl).toEqual({ ca: 'PEM', rejectUnauthorized: true });
    });

    it('throws for verify-full/verify-ca without CA', () => {
      process.env.DATABASE_URL = 'postgresql://h/db?sslmode=verify-ca';
      expect(() => createPgPoolConfig()).toThrow(/requires a CA file/);
    });

    it('falls back to rejectUnauthorized default true for require', () => {
      process.env.DATABASE_URL = 'postgresql://h/db?sslmode=require';
      expect(createPgPoolConfig().ssl).toEqual({ rejectUnauthorized: true });
    });

    it('DATABASE_SSL=true enables TLS and reject flag can be disabled', () => {
      process.env.DATABASE_URL = 'postgresql://h/db';
      process.env.DATABASE_SSL = 'true';
      process.env.DATABASE_SSL_REJECT_UNAUTHORIZED = 'false';
      expect(createPgPoolConfig().ssl).toEqual({ rejectUnauthorized: false });
    });
  });
});
