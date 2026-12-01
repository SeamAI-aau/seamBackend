import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard.handleRequest', () => {
  const ctx = { getHandler: jest.fn(), getClass: jest.fn() } as never;
  const make = (skip?: boolean) =>
    new JwtAuthGuard({ getAllAndOverride: jest.fn().mockReturnValue(skip) } as never);

  it('rethrows the passport error', () => {
    const err = new Error('bad');
    expect(() => make().handleRequest(err, false, null, ctx)).toThrow(err);
  });
  it('throws Unauthorized when no user', () => {
    expect(() => make().handleRequest(null, false, null, ctx)).toThrow(UnauthorizedException);
  });
  it('forbids unverified email unless skipped', () => {
    const user = { id: 'u', emailVerified: false };
    expect(() => make(false).handleRequest(null, user, null, ctx)).toThrow(ForbiddenException);
    expect(make(true).handleRequest(null, user, null, ctx)).toBe(user);
  });
  it('returns verified or unknown-verification users', () => {
    const verified = { id: 'u', emailVerified: true };
    expect(make().handleRequest(null, verified, null, ctx)).toBe(verified);
    const unknown = { id: 'u' };
    expect(make().handleRequest(null, unknown, null, ctx)).toBe(unknown);
  });
});
