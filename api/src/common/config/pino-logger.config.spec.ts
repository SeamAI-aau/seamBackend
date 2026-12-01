import { buildPinoHttpOptions, sanitizeLogContext } from './pino-logger.config';

describe('pino-logger.config', () => {
  const env = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = env;
  });

  it('uses debug + pretty transport outside production', () => {
    process.env.NODE_ENV = 'development';
    const o = buildPinoHttpOptions();
    expect(o.level).toBe('debug');
    expect(o.transport).toEqual({ target: 'pino-pretty', options: { singleLine: true } });
  });

  it('uses info and no transport in production', () => {
    process.env.NODE_ENV = 'production';
    const o = buildPinoHttpOptions();
    expect(o.level).toBe('info');
    expect(o.transport).toBeUndefined();
  });

  it('redacts configured paths', () => {
    const o: any = buildPinoHttpOptions();
    expect(o.redact.censor).toBe('[Redacted]');
    expect(o.redact.paths).toEqual(
      expect.arrayContaining(['req.headers.cookie', 'req.body.password', 'passwordHash']),
    );
  });

  it('serializes req with sensitive headers redacted', () => {
    const o: any = buildPinoHttpOptions();
    const out = o.serializers.req({
      id: 'r1',
      method: 'GET',
      url: '/x',
      socket: { remoteAddress: '1.1.1.1', remotePort: 9 },
      headers: { Cookie: 'a', authorization: 'b', 'x-worker-secret': 'c', accept: 'json' },
    });
    expect(out).toEqual({
      id: 'r1',
      method: 'GET',
      url: '/x',
      remoteAddress: '1.1.1.1',
      remotePort: 9,
      headers: {
        Cookie: '[Redacted]',
        authorization: '[Redacted]',
        'x-worker-secret': '[Redacted]',
        accept: 'json',
      },
    });
  });

  it('serializes req without headers/socket', () => {
    const o: any = buildPinoHttpOptions();
    expect(o.serializers.req({ method: 'GET' }).headers).toBeUndefined();
  });

  it('serializes res', () => {
    const o: any = buildPinoHttpOptions();
    expect(o.serializers.res({ statusCode: 201, headers: { a: 1 } })).toEqual({ statusCode: 201 });
  });

  it('genReqId uses x-request-id or random uuid', () => {
    const o: any = buildPinoHttpOptions();
    expect(o.genReqId({ headers: { 'x-request-id': 'abc' } })).toBe('abc');
    expect(o.genReqId({ headers: {} })).toMatch(/^[0-9a-f-]{36}$/);
    expect(o.genReqId({ headers: { 'x-request-id': ['a'] } })).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('customProps includes seamClient only when set', () => {
    const o: any = buildPinoHttpOptions();
    expect(o.customProps({ id: 'i', headers: { 'x-seam-client': 'ext' } })).toEqual({
      requestId: 'i',
      seamClient: 'ext',
    });
    expect(o.customProps({ id: 'i', headers: {} })).toEqual({ requestId: 'i' });
  });

  it('customReceivedMessage', () => {
    const o: any = buildPinoHttpOptions();
    expect(o.customReceivedMessage({ method: 'POST', url: '/a' })).toBe('POST /a');
  });

  it('sanitizeLogContext redacts nested/array sensitive keys', () => {
    expect(
      sanitizeLogContext({
        Password: 'x',
        a: { token: 't', ok: 1, list: [{ clientSecret: 's', n: null }, 'str'] },
        u: undefined,
      }),
    ).toEqual({
      Password: '[Redacted]',
      a: { token: '[Redacted]', ok: 1, list: [{ clientSecret: '[Redacted]', n: null }, 'str'] },
      u: undefined,
    });
  });
});
