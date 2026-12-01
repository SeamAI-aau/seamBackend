import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { CurrentUser } from './current-user.decorator';
import { ROLES_KEY, Roles } from './roles.decorator';
import {
  SKIP_EMAIL_VERIFICATION_KEY,
  SkipEmailVerification,
} from './skip-email-verification.decorator';

describe('decorators', () => {
  it('CurrentUser returns request.user', () => {
    class T {
      m(@CurrentUser() _u: unknown) {}
    }
    const meta = Reflect.getMetadata(ROUTE_ARGS_METADATA, T, 'm');
    const factory = Object.values(meta as Record<string, any>)[0].factory;
    const user = { userId: 'u' };
    const ctx = { switchToHttp: () => ({ getRequest: () => ({ user }) }) };
    expect(factory(undefined, ctx)).toBe(user);
  });

  it('Roles sets metadata', () => {
    class T {
      @Roles('ADMIN' as never, 'USER' as never)
      m() {}
    }
    expect(ROLES_KEY).toBe('roles');
    expect(Reflect.getMetadata(ROLES_KEY, T.prototype.m)).toEqual(['ADMIN', 'USER']);
  });

  it('SkipEmailVerification sets metadata', () => {
    class T {
      @SkipEmailVerification()
      m() {}
    }
    expect(Reflect.getMetadata(SKIP_EMAIL_VERIFICATION_KEY, T.prototype.m)).toBe(true);
  });
});
