import * as fs from 'fs';
import * as Joi from 'joi';

let forRootArg: any;
jest.mock('@nestjs/config', () => ({
  ConfigModule: {
    forRoot: jest.fn((arg) => {
      forRootArg = arg;
      return { module: class Dyn {} };
    }),
  },
}));
jest.mock('fs', () => ({ ...jest.requireActual('fs'), existsSync: jest.fn() }));

const valid = {
  JWT_SECRET: '0123456789',
  DATABASE_URL: 'postgresql://h/db',
  CLOUDINARY_CLOUD_NAME: 'c',
  CLOUDINARY_API_KEY: 'k',
  CLOUDINARY_API_SECRET: 's',
  TOKEN_ENCRYPTION_SECRET: '0123456789abcdef',
};

function load(exists: (p: string) => boolean = () => false) {
  (fs.existsSync as jest.Mock).mockImplementation(exists);
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('./config.module');
  });
  return forRootArg;
}

describe('ConfigModule', () => {
  it('registers globally and resolves only existing env files', () => {
    const cwd = process.cwd();
    const arg = load((p) => p === `${cwd}/.env` || p === `${cwd}/api/.env`);
    expect(arg.isGlobal).toBe(true);
    expect(arg.envFilePath).toEqual([`${cwd}/api/.env`, `${cwd}/.env`]);
  });

  it('returns empty env path list when no files exist', () => {
    expect(load().envFilePath).toEqual([]);
  });

  describe('validation schema', () => {
    const schema: Joi.ObjectSchema = load().validationSchema;
    const check = (o: Record<string, unknown>) => schema.validate(o);

    it('applies defaults', () => {
      const { error, value } = check(valid);
      expect(error).toBeUndefined();
      expect(value).toMatchObject({
        PORT: 3000,
        JWT_ACCESS_TOKEN_EXPIRES_IN: '15m',
        JWT_REFRESH_TOKEN_EXPIRES_IN: '7d',
        BCRYPT_SALT_ROUNDS: 10,
        REDIS_HOST: 'localhost',
        REDIS_PORT: 6379,
        APP_NAME: 'Seam',
      });
    });

    it.each(Object.keys(valid))('requires %s', (key) => {
      const o: Record<string, unknown> = { ...valid };
      delete o[key];
      expect(check(o).error?.message).toContain(key);
    });

    it('rejects short secrets', () => {
      expect(check({ ...valid, JWT_SECRET: 'short' }).error).toBeDefined();
      expect(check({ ...valid, TOKEN_ENCRYPTION_SECRET: '123456789012345' }).error).toBeDefined();
    });

    it('rejects bad values', () => {
      expect(check({ ...valid, DATABASE_SSL: 'yes' }).error).toBeDefined();
      expect(check({ ...valid, DATABASE_POOL_SIZE: 0 }).error).toBeDefined();
      expect(check({ ...valid, DATABASE_POOL_SIZE: 51 }).error).toBeDefined();
      expect(check({ ...valid, GITHUB_SYNC_REPEAT_MS: 1000 }).error).toBeDefined();
      expect(check({ ...valid, REALTIME_REDIS_ADAPTER: 'true' }).error).toBeDefined();
      expect(check({ ...valid, MAIL_FROM: 'nope' }).error).toBeDefined();
      expect(check({ ...valid, JIRA_REDIRECT_URI: 'not a uri' }).error).toBeDefined();
      expect(check({ ...valid, AI_ENGINE_REQUEST_TIMEOUT_MS: 10 }).error).toBeDefined();
      expect(check({ ...valid, MEETING_UPLOAD_MAX_MB: 4096 }).error).toBeDefined();
      expect(check({ ...valid, PORT: 'abc' }).error).toBeDefined();
    });

    it('accepts valid optional values and empty-allowed strings', () => {
      const { error } = check({
        ...valid,
        DATABASE_SSL: 'true',
        DATABASE_POOL_SIZE: 10,
        DATABASE_SSL_CA_PATH: '',
        REDIS_PASSWORD: '',
        CORS_ORIGINS: '',
        AUTH_COOKIE_CROSS_SITE: '1',
        DISABLE_QUEUES: 'true',
        REALTIME_REDIS_ADAPTER: 'force',
        AI_ENGINE_BASE_URL: '',
        SMTP_SECURE: true,
        MAIL_FROM: 'a@b.com',
        APP_URL: 'https://x.io',
      });
      expect(error).toBeUndefined();
    });
  });
});
