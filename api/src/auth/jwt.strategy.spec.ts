import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';

function build(secret: string | undefined = 'secret-secret', user: any = undefined) {
  const config = { get: jest.fn().mockReturnValue(secret) };
  const repo = { findById: jest.fn().mockResolvedValue(user) };
  return { strategy: () => new JwtStrategy(config as never, repo as never), repo, config };
}

describe('JwtStrategy', () => {
  it('throws when JWT_SECRET missing', () => {
    expect(build('').strategy).toThrow('JWT_SECRET environment variable must be defined');
  });

  it('constructs with a secret', () => {
    const { strategy, config } = build();
    expect(strategy()).toBeInstanceOf(JwtStrategy);
    expect(config.get).toHaveBeenCalledWith('JWT_SECRET');
  });

  describe('validate', () => {
    it.each([null, {}, { sub: 'u' }, { email: 'e' }])('rejects invalid payload %p', async (p) => {
      const { strategy } = build();
      await expect(strategy().validate(p as never)).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects tokens carrying a purpose claim (e.g. OAuth state) or lacking sub', async () => {
      const { strategy, repo } = build('secret-secret', { id: 'u', email: 'e' });
      await expect(
        strategy().validate({ sub: 'u', email: 'e', purpose: 'google_auth' } as never),
      ).rejects.toMatchObject({ response: { code: 'INVALID_TOKEN' } });
      await expect(
        strategy().validate({ email: 'e', purpose: 'google_auth' } as never),
      ).rejects.toMatchObject({ response: { code: 'INVALID_TOKEN' } });
      expect(repo.findById).not.toHaveBeenCalled();
    });

    it('rejects when user no longer exists', async () => {
      const { strategy, repo } = build('secret-secret', null);
      await expect(strategy().validate({ sub: 'u', email: 'e' } as never)).rejects.toMatchObject({
        response: { code: 'INVALID_TOKEN', message: 'User no longer exists' },
      });
      expect(repo.findById).toHaveBeenCalledWith('u');
    });

    it('maps user to request principal', async () => {
      const user = { id: 'u', email: 'e', role: 'ADMIN', emailVerifiedAt: new Date() };
      const { strategy } = build('secret-secret', user);
      await expect(strategy().validate({ sub: 'u', email: 'e' } as never)).resolves.toEqual({
        userId: 'u',
        email: 'e',
        role: 'ADMIN',
        emailVerified: true,
      });
    });

    it('emailVerified false when not verified', async () => {
      const user = { id: 'u', email: 'e', role: 'USER', emailVerifiedAt: null };
      const { strategy } = build('secret-secret', user);
      const r = await strategy().validate({ sub: 'u', email: 'e' } as never);
      expect(r.emailVerified).toBe(false);
    });
  });
});
