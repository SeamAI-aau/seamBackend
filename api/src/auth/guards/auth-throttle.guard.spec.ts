import { HttpException } from '@nestjs/common';
import { AuthThrottleGuard } from './auth-throttle.guard';

describe('AuthThrottleGuard', () => {
  let n = 0;
  const ctx = (req: unknown) => ({ switchToHttp: () => ({ getRequest: () => req }) }) as never;
  const uniq = () => `10.0.0.${++n}`;

  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-01-01')));
  afterEach(() => jest.useRealTimers());

  it('allows up to max requests then throws 429', () => {
    const g = new AuthThrottleGuard(2, 1000);
    const c = ctx({ headers: {}, ip: uniq() });
    expect(g.canActivate(c)).toBe(true);
    expect(g.canActivate(c)).toBe(true);
    expect(() => g.canActivate(c)).toThrow(HttpException);
  });
  it('resets after the window', () => {
    const g = new AuthThrottleGuard(1, 1000);
    const c = ctx({ headers: {}, ip: uniq() });
    g.canActivate(c);
    expect(() => g.canActivate(c)).toThrow(HttpException);
    jest.advanceTimersByTime(1001);
    expect(g.canActivate(c)).toBe(true);
  });
  it('ignores a spoofed x-forwarded-for header and keys by req.ip', () => {
    const g = new AuthThrottleGuard(1, 1000);
    const ip = uniq();
    g.canActivate(ctx({ headers: { 'x-forwarded-for': 'spoof-1' }, ip }));
    // Rotating the header must not grant a fresh bucket.
    expect(() => g.canActivate(ctx({ headers: { 'x-forwarded-for': 'spoof-2' }, ip }))).toThrow(HttpException);
    // A different real ip is a different bucket regardless of the header.
    expect(g.canActivate(ctx({ headers: { 'x-forwarded-for': 'spoof-1' }, ip: uniq() }))).toBe(true);
  });
  it('falls back to socket address, then unknown', () => {
    const g = new AuthThrottleGuard(1, 1000);
    const addr = uniq();
    g.canActivate(ctx({ headers: {}, socket: { remoteAddress: addr } }));
    expect(() => g.canActivate(ctx({ headers: {}, socket: { remoteAddress: addr } }))).toThrow(HttpException);
    const g2 = new AuthThrottleGuard(1, 1000);
    g2.canActivate(ctx({ headers: {}, socket: {} }));
    expect(() => g2.canActivate(ctx({ headers: {}, socket: {} }))).toThrow(HttpException);
    expect(() => g2.canActivate(ctx({ headers: {} }))).toThrow(HttpException);
  });
  it('purges expired buckets so the map cannot leak', () => {
    const buckets = (AuthThrottleGuard as unknown as { buckets: Map<string, unknown> }).buckets;
    const g = new AuthThrottleGuard(5, 1000);
    const stale = uniq();
    g.canActivate(ctx({ headers: {}, ip: stale }));
    expect(buckets.has(stale)).toBe(true);
    jest.advanceTimersByTime(61_000);
    g.canActivate(ctx({ headers: {}, ip: uniq() }));
    expect(buckets.has(stale)).toBe(false);
  });
  it('uses default limits', () => {
    const g = new AuthThrottleGuard();
    const c = ctx({ headers: {}, ip: uniq() });
    for (let i = 0; i < 10; i++) g.canActivate(c);
    expect(() => g.canActivate(c)).toThrow(HttpException);
  });
});
