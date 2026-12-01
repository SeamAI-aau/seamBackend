const ctorArgs: unknown[] = [];
jest.mock('@prisma/client', () => ({
  PrismaClient: class {
    constructor(o: unknown) {
      ctorArgs.push(o);
    }
  },
}));
jest.mock('@prisma/adapter-pg', () => ({
  PrismaPg: jest.fn().mockImplementation(() => ({ kind: 'adapter' })),
}));
jest.mock('pg', () => ({ Pool: jest.fn() }));
jest.mock('./pg-pool.config', () => ({ createPgPoolConfig: jest.fn(() => ({ max: 1 })) }));

describe('prisma.client', () => {
  it('exports a PrismaClient built with the pg adapter', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { prisma } = require('./prisma.client');
    expect(prisma).toBeDefined();
    expect(ctorArgs[0]).toEqual({ adapter: { kind: 'adapter' } });
  });
});
