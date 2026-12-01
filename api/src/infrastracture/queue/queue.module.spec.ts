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
