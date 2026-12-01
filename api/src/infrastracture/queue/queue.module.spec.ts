import 'reflect-metadata';
describe('QueueModule', () => {
  const saved = process.env.DISABLE_QUEUES;
  afterEach(() => {
    if (saved === undefined) delete process.env.DISABLE_QUEUES;
    else process.env.DISABLE_QUEUES = saved;
  });

  function load(): any {
    let mod: any;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      mod = require('./queue.module').QueueModule;
    });
    return mod;
  }

  it('registers BullMQ when queues enabled', () => {
    delete process.env.DISABLE_QUEUES;
    const imports = Reflect.getMetadata('imports', load());
    expect(imports).toHaveLength(1);
    expect(imports[0].module.name).toBe('BullModule');
  });

  it('registers nothing when DISABLE_QUEUES=true', () => {
    process.env.DISABLE_QUEUES = 'true';
    expect(Reflect.getMetadata('imports', load())).toEqual([]);
  });

  describe('DISABLE_QUEUES from .env files', () => {
    const fs = require('fs') as typeof import('fs');
    const os = require('os') as typeof import('os');
    const path = require('path') as typeof import('path');
    const cwd = process.cwd();
    let dir: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qdis-'));
      jest.spyOn(process, 'cwd').mockReturnValue(dir);
      delete process.env.DISABLE_QUEUES;
    });
    afterEach(() => {
      jest.restoreAllMocks();
      fs.rmSync(dir, { recursive: true, force: true });
      expect(cwd).toBeDefined();
    });

    it('honours DISABLE_QUEUES=true from a .env file when not in process env', () => {
      fs.writeFileSync(path.join(dir, '.env'), 'DISABLE_QUEUES=true\n');
      expect(Reflect.getMetadata('imports', load())).toEqual([]);
    });

    it('stays enabled when .env says false or sets nothing', () => {
      fs.writeFileSync(path.join(dir, '.env'), 'DISABLE_QUEUES=false\n');
      expect(Reflect.getMetadata('imports', load())).toHaveLength(1);
      fs.writeFileSync(path.join(dir, '.env'), 'OTHER=1\n');
      expect(Reflect.getMetadata('imports', load())).toHaveLength(1);
    });

    it('process env wins over the .env file', () => {
      fs.writeFileSync(path.join(dir, '.env'), 'DISABLE_QUEUES=true\n');
      process.env.DISABLE_QUEUES = 'false';
      expect(Reflect.getMetadata('imports', load())).toHaveLength(1);
    });
  });

  it('bull connection factory builds redis options from config', () => {
    delete process.env.DISABLE_QUEUES;
    const imports = Reflect.getMetadata('imports', load());
    const provider = imports[0].providers.find((p: any) => typeof p.useFactory === 'function');
    const mk = (v: Record<string, unknown>) =>
      provider.useFactory({ get: (k: string, d?: unknown) => (k in v ? v[k] : d) });
    expect(mk({}).connection).toEqual({ host: 'localhost', port: 6379 });
    expect(mk({ REDIS_HOST: 'r', REDIS_PORT: 1, REDIS_PASSWORD: 'p', REDIS_TLS: 'true' }).connection).toEqual({
      host: 'r',
      port: 1,
      password: 'p',
      tls: {},
    });
  });
});
