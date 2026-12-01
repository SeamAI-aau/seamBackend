const connect = jest.fn();
const on = jest.fn();
const ctorArgs: unknown[] = [];

jest.mock('@prisma/client', () => ({
  PrismaClient: class {
    $connect = connect;
    $on = on;
    constructor(opts: unknown) {
      ctorArgs.push(opts);
    }
  },
}));
jest.mock('@prisma/adapter-pg', () => ({
  PrismaPg: jest.fn().mockImplementation((pool) => ({ adapterOf: pool })),
}));
jest.mock('pg', () => ({ Pool: jest.fn().mockImplementation((cfg) => ({ cfg })) }));
jest.mock('./pg-pool.config', () => ({
  createPgPoolConfig: jest.fn(() => ({ connectionString: 'postgres://x' })),
}));

import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  beforeEach(() => jest.clearAllMocks());

  it('builds pool and adapter and passes adapter to PrismaClient', () => {
    new PrismaService();
    expect(Pool).toHaveBeenCalledWith({ connectionString: 'postgres://x' });
    expect(PrismaPg).toHaveBeenCalled();
    expect(ctorArgs[ctorArgs.length - 1]).toEqual({
      adapter: { adapterOf: { cfg: { connectionString: 'postgres://x' } } },
    });
  });

  it('connects on module init', async () => {
    await new PrismaService().onModuleInit();
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('closes the app on beforeExit', async () => {
    const app = { close: jest.fn().mockResolvedValue(undefined) };
    await new PrismaService().enableShutdownHooks(app as never);
    expect(on).toHaveBeenCalledWith('beforeExit', expect.any(Function));
    await on.mock.calls[0][1]();
    expect(app.close).toHaveBeenCalled();
  });
});
