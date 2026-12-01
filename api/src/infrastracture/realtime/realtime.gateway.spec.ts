import { RealtimeGateway } from './realtime.gateway';
import { attachRedisSocketAdapter } from './realtime-redis.adapter';

jest.mock('./realtime-redis.adapter', () => ({ attachRedisSocketAdapter: jest.fn() }));
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('RealtimeGateway', () => {
  const jwt = { verify: jest.fn() };
  const prisma = { project: { findMany: jest.fn() } };
  const realtime = { setServer: jest.fn() };
  const config = {};
  let gw: RealtimeGateway;
  let mw: (socket: any, next: jest.Mock) => void;

  beforeEach(() => {
    jest.clearAllMocks();
    gw = new RealtimeGateway(jwt as never, prisma as never, realtime as never, config as never);
    const server: any = { use: jest.fn((fn) => (mw = fn)) };
    gw.afterInit(server);
  });

  const sock = (handshake: any) => ({ handshake: { auth: {}, headers: {}, ...handshake }, data: undefined as any });
  const run = (handshake: any) => {
    const s = sock(handshake);
    const next = jest.fn();
    mw(s, next);
    return { s, next };
  };

  it('attaches redis adapter', () => {
    expect(attachRedisSocketAdapter).toHaveBeenCalled();
  });

  it('accepts auth.token', () => {
    jwt.verify.mockReturnValue({ sub: 'u1' });
    const { s, next } = run({ auth: { token: ' tok ' } });
    expect(jwt.verify).toHaveBeenCalledWith('tok');
    expect(s.data.userId).toBe('u1');
    expect(next).toHaveBeenCalledWith();
  });

  it('accepts bearer header', () => {
    jwt.verify.mockReturnValue({ sub: 'u1' });
    run({ headers: { authorization: 'Bearer abc' } });
    expect(jwt.verify).toHaveBeenCalledWith('abc');
  });

  it('rejects malformed authorization header', () => {
    const { next } = run({ headers: { authorization: 'Basic x' } });
    expect(next.mock.calls[0][0].message).toBe('Unauthorized');
  });

  it('falls back to the cookie when authorization is not a Bearer header', () => {
    jwt.verify.mockReturnValue({ sub: 'u1' });
    const { next } = run({ headers: { authorization: 'Basic x', cookie: 'accessToken=ck' } });
    expect(jwt.verify).toHaveBeenCalledWith('ck');
    expect(next).toHaveBeenCalledWith();
  });

  it('falls back to bearer header when auth.token is blank, and to cookie when bearer is empty', () => {
    jwt.verify.mockReturnValue({ sub: 'u1' });
    run({ auth: { token: '   ' }, headers: { authorization: 'Bearer abc' } });
    expect(jwt.verify).toHaveBeenLastCalledWith('abc');
    run({ auth: { token: 5 }, headers: { authorization: 'Bearer    ', cookie: 'accessToken=ck2' } });
    expect(jwt.verify).toHaveBeenLastCalledWith('ck2');
  });

  it('prefers auth.token over header and cookie', () => {
    jwt.verify.mockReturnValue({ sub: 'u1' });
    run({ auth: { token: 't' }, headers: { authorization: 'Bearer b', cookie: 'accessToken=c' } });
    expect(jwt.verify).toHaveBeenCalledWith('t');
  });

  it('accepts accessToken cookie (decoded)', () => {
    jwt.verify.mockReturnValue({ sub: 'u1' });
    run({ headers: { cookie: 'a=1; accessToken=x%20y; b=2' } });
    expect(jwt.verify).toHaveBeenCalledWith('x y');
  });

  it('cookie with bad encoding is used raw; ignores pieces without =', () => {
    jwt.verify.mockReturnValue({ sub: 'u1' });
    run({ headers: { cookie: 'junk; accessToken=%E0%A4%A' } });
    expect(jwt.verify).toHaveBeenCalledWith('%E0%A4%A');
  });

  it.each([
    [{ headers: { cookie: 'accessToken=' } }],
    [{ headers: { cookie: 'other=1' } }],
    [{}],
  ])('rejects without token %#', (hs) => {
    const { next } = run(hs);
    expect(next.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(jwt.verify).not.toHaveBeenCalled();
  });

  it('rejects payload without sub and verify errors', () => {
    jwt.verify.mockReturnValue({});
    expect(run({ auth: { token: 't' } }).next.mock.calls[0][0]).toBeInstanceOf(Error);
    jwt.verify.mockImplementation(() => {
      throw new Error('bad');
    });
    expect(run({ auth: { token: 't' } }).next.mock.calls[0][0].message).toBe('Unauthorized');
  });

  describe('handleConnection', () => {
    it('disconnects when unauthenticated', async () => {
      const client: any = { data: {}, disconnect: jest.fn(), join: jest.fn() };
      await gw.handleConnection(client);
      expect(client.disconnect).toHaveBeenCalledWith(true);
      expect(client.join).not.toHaveBeenCalled();
    });

    it('joins user and project rooms and sets server', async () => {
      prisma.project.findMany.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]);
      const client: any = { data: { userId: 'u1' }, disconnect: jest.fn(), join: jest.fn() };
      await gw.handleConnection(client);
      expect(client.join).toHaveBeenCalledWith('user:u1');
      expect(client.join).toHaveBeenCalledWith('project:p1');
      expect(client.join).toHaveBeenCalledWith('project:p2');
      expect(realtime.setServer).toHaveBeenCalled();
    });
  });

  it('handleDisconnect is a no-op', () => {
    expect(gw.handleDisconnect({} as never)).toBeUndefined();
  });
});
