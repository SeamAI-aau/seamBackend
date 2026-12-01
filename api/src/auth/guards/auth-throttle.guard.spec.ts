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
  it('keys by first x-forwarded-for entry', () => {
    const g = new AuthThrottleGuard(1, 1000);
    const ip = uniq();
    g.canActivate(ctx({ headers: { 'x-forwarded-for': `${ip}, 1.1.1.1` }, ip: 'a' }));
    expect(() => g.canActivate(ctx({ headers: { 'x-forwarded-for': `${ip}, 2.2.2.2` }, ip: 'b' }))).toThrow(
      HttpException,
    );
  });
  it('falls back to socket address, then unknown', () => {
    const g = new AuthThrottleGuard(1, 1000);
    const addr = uniq();
    g.canActivate(ctx({ headers: {}, socket: { remoteAddress: addr } }));
    expect(() => g.canActivate(ctx({ headers: {}, socket: { remoteAddress: addr } }))).toThrow(HttpException);
    const g2 = new AuthThrottleGuard(1, 1000);
    g2.canActivate(ctx({ headers: {}, socket: {} }));
    expect(() => g2.canActivate(ctx({ headers: { 'x-forwarded-for': '' }, socket: {} }))).toThrow(HttpException);
  });
  it('uses default limits', () => {
    const g = new AuthThrottleGuard();
    const c = ctx({ headers: {}, ip: uniq() });
    for (let i = 0; i < 10; i++) g.canActivate(c);
    expect(() => g.canActivate(c)).toThrow(HttpException);
  });
});
