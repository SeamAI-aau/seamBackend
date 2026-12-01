const connect = jest.fn();
const on = jest.fn();
const disconnect = jest.fn();
const ctorArgs: unknown[] = [];

jest.mock('@prisma/client', () => ({
  PrismaClient: class {
    $connect = connect;
    $on = on;
    $disconnect = disconnect;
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

  it('disconnects on module destroy', async () => {
    await new PrismaService().onModuleDestroy();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('does not use the unsupported beforeExit hook', () => {
    expect((PrismaService.prototype as any).enableShutdownHooks).toBeUndefined();
    expect(on).not.toHaveBeenCalled();
  });
});
