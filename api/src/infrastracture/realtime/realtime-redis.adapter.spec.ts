import { attachRedisSocketAdapter } from './realtime-redis.adapter';

const duplicate = jest.fn();
const redisCtor = jest.fn();
jest.mock('ioredis', () => ({
  __esModule: true,
  default: function (this: any, conn: unknown) {
    redisCtor(conn);
    this.on = jest.fn();
    this.duplicate = () => {
      duplicate();
      return { on: jest.fn() };
    };
  },
}));
const createAdapter = jest.fn(() => 'ADAPTER');
jest.mock('@socket.io/redis-adapter', () => ({ createAdapter: (...a: any[]) => (createAdapter as any)(...a) }));

const cfg = (v: Record<string, unknown>) => ({
  get: jest.fn((k: string, d?: unknown) => (k in v ? v[k] : d)),
});

describe('attachRedisSocketAdapter', () => {
  const server = { adapter: jest.fn() };
  beforeEach(() => jest.clearAllMocks());

  it('skips when adapter disabled', () => {
    attachRedisSocketAdapter(server as never, cfg({ REALTIME_REDIS_ADAPTER: 'false' }) as never);
    attachRedisSocketAdapter(server as never, cfg({ DISABLE_QUEUES: 'true' }) as never);
    expect(redisCtor).not.toHaveBeenCalled();
  });

  it('skips when no host and not forced', () => {
    attachRedisSocketAdapter(server as never, cfg({ REDIS_HOST: '  ' }) as never);
    expect(redisCtor).not.toHaveBeenCalled();
  });

  it('attaches with host, password and tls', () => {
    attachRedisSocketAdapter(
      server as never,
      cfg({ REDIS_HOST: 'h', REDIS_PORT: 1, REDIS_PASSWORD: 'p', REDIS_TLS: 'true' }) as never,
    );
    expect(redisCtor).toHaveBeenCalledWith({ host: 'h', port: 1, password: 'p', tls: {} });
    expect(duplicate).toHaveBeenCalled();
    expect(server.adapter).toHaveBeenCalledWith('ADAPTER');
  });

  it('force bypasses disabled/host checks and defaults to localhost', () => {
    attachRedisSocketAdapter(
      server as never,
      cfg({ REALTIME_REDIS_ADAPTER: 'force', DISABLE_QUEUES: 'true' }) as never,
    );
    expect(redisCtor).toHaveBeenCalledWith({ host: 'localhost', port: 6379 });
    expect(server.adapter).toHaveBeenCalled();
  });
});
