describe('JiraModule', () => {
  const saved = process.env.DISABLE_QUEUES;
  afterEach(() => {
    if (saved === undefined) delete process.env.DISABLE_QUEUES;
    else process.env.DISABLE_QUEUES = saved;
  });

  function load(): any {
    let m: any;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      m = {
        mod: require('./jira.module').JiraModule,
        queue: require('./queue/jira-sync.queue').JiraSyncQueue,
        proc: require('./queue/jira.sync.processor').JiraSyncProcessor,
        noop: require('./queue/noop-jira-sync.queue').NoopJiraSyncQueue,
        tok: require('./jira.tokens').JIRA_REPOSITORY,
        impl: require('../../prisma/repositories/prisma-jira.repository').PrismaJiraRepository,
      };
    });
    return m;
  }
  const meta = (M: any, k: string) => (Reflect.getMetadata(k, M) ?? []) as any[];

  it('wires real queue, processor and BullModule when queues enabled', () => {
    delete process.env.DISABLE_QUEUES;
    const m = load();
    const providers = meta(m.mod, 'providers');
    expect(providers).toEqual(expect.arrayContaining([m.queue, m.proc]));
    expect(providers.some((p) => p?.provide === m.queue)).toBe(false);
    expect(meta(m.mod, 'imports').some((i) => i?.module?.name === 'BullModule')).toBe(true);
    expect(meta(m.mod, 'exports')).toContain(m.queue);
  });

  it('uses the Noop queue and no BullModule when DISABLE_QUEUES=true', () => {
    process.env.DISABLE_QUEUES = 'true';
    const m = load();
    expect(meta(m.mod, 'providers')).toContainEqual({ provide: m.queue, useClass: m.noop });
    expect(meta(m.mod, 'providers')).not.toContain(m.proc);
    expect(meta(m.mod, 'imports').some((i) => i?.module?.name === 'BullModule')).toBe(false);
  });

  it('maps repository token to the Prisma implementation', () => {
    const m = load();
    expect(meta(m.mod, 'providers')).toContainEqual({ provide: m.tok, useClass: m.impl });
  });
});
