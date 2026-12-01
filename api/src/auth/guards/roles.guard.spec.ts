import { RolesGuard } from './roles.guard';
import { AppException } from '../../common/errors/app.exception';

describe('RolesGuard', () => {
  const ctx = (role?: string) =>
    ({
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
    }) as never;
  const make = (roles: unknown) => new RolesGuard({ getAllAndOverride: jest.fn().mockReturnValue(roles) } as never);

  it('allows when no roles required', () => {
    expect(make(undefined).canActivate(ctx('DEVELOPER'))).toBe(true);
  });
  it('allows matching role', () => {
    expect(make(['SCRUM_MASTER']).canActivate(ctx('SCRUM_MASTER'))).toBe(true);
  });
  it('forbids non-matching role', () => {
    expect(() => make(['SCRUM_MASTER']).canActivate(ctx('DEVELOPER'))).toThrow(AppException);
  });
});
