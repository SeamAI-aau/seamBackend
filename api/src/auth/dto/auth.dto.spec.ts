import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

type Ctor<T> = new () => T;
async function check<T extends object>(cls: Ctor<T>, plain: unknown) {
  const obj = plainToInstance(cls, plain);
  const errors = await validate(obj, { whitelist: true, forbidNonWhitelisted: true });
  return { obj, props: errors.map((e) => e.property) };
}
const UUID = '123e4567-e89b-42d3-a456-426614174000';

import { LoginDto } from './login.dto';
import { RegisterDto } from './register.dto';
import { ForgotPasswordDto } from './forgot-password.dto';
import { ResetPasswordDto } from './reset-password.dto';
import { ChangePasswordDto } from './change-password.dto';
import { VerifyEmailDto } from './verify-email.dto';
import { ResendVerificationDto } from './resend-verification.dto';

const PW = 'Passw0rdX';
const TOKEN = 'a'.repeat(32);

describe('auth DTOs', () => {
  describe('LoginDto', () => {
    it('accepts valid payload', async () => {
      expect((await check(LoginDto, { email: 'a@b.co', password: 'x' })).props).toEqual([]);
    });
    it.each([
      [{ password: 'x' }, 'email'],
      [{ email: 'a@b.co' }, 'password'],
      [{ email: 'nope', password: 'x' }, 'email'],
      [{ email: 'a@b.co', password: 123 }, 'password'],
      [{ email: 'a@b.co', password: 'x', extra: 1 }, 'extra'],
    ])('rejects %j (%s)', async (p, prop) => {
      expect((await check(LoginDto, p)).props).toContain(prop);
    });
  });

  describe('RegisterDto', () => {
    const base = { email: 'a@b.co', name: 'Ann', password: PW };
    it('accepts valid payload with and without intent', async () => {
      expect((await check(RegisterDto, base)).props).toEqual([]);
      expect((await check(RegisterDto, { ...base, registrationIntent: 'scrum_master' })).props).toEqual([]);
    });
    it.each([
      [{ ...base, email: undefined }, 'email'],
      [{ ...base, name: undefined }, 'name'],
      [{ ...base, password: undefined }, 'password'],
      [{ ...base, email: 'bad' }, 'email'],
      [{ ...base, name: 5 }, 'name'],
      [{ ...base, password: 'Pass0rd' }, 'password'], // 7 chars
      [{ ...base, password: 'password1' }, 'password'], // no upper
      [{ ...base, password: 'PASSWORD1' }, 'password'], // no lower
      [{ ...base, password: 'Passwordd' }, 'password'], // no digit
      [{ ...base, registrationIntent: 'admin' }, 'registrationIntent'],
      [{ ...base, role: 'ADMIN' }, 'role'],
    ])('rejects %j (%s)', async (p, prop) => {
      expect((await check(RegisterDto, p)).props).toContain(prop);
    });
    it('accepts 8-char boundary password', async () => {
      expect((await check(RegisterDto, { ...base, password: 'Passw0rd' })).props).toEqual([]);
    });
    it('does not trim or lowercase email / accepts empty name (documented behaviour)', async () => {
      const r = await check(RegisterDto, { ...base, name: '' });
      expect(r.props).toEqual([]);
    });
  });

  describe('ForgotPasswordDto', () => {
    it.each([[{ email: 'a@b.co' }, true], [{}, false], [{ email: 'x' }, false], [{ email: 'a@b.co', z: 1 }, false]])(
      '%j -> valid=%s',
      async (p, ok) => {
        expect((await check(ForgotPasswordDto, p)).props.length === 0).toBe(ok);
      },
    );
  });

  describe('ResetPasswordDto', () => {
    it.each([
      [{ token: TOKEN, newPassword: PW }, true],
      [{ token: 'a'.repeat(31), newPassword: PW }, false],
      [{ newPassword: PW }, false],
      [{ token: TOKEN }, false],
      [{ token: TOKEN, newPassword: 'weak' }, false],
      [{ token: TOKEN, newPassword: 'alllowercase1' }, false],
      [{ token: TOKEN, newPassword: PW, x: 1 }, false],
      [{ token: 1, newPassword: PW }, false],
    ])('%j -> valid=%s', async (p, ok) => {
      expect((await check(ResetPasswordDto, p)).props.length === 0).toBe(ok);
    });
  });

  describe('ChangePasswordDto', () => {
    it.each([
      [{ currentPassword: 'old', newPassword: PW }, true],
      [{ currentPassword: '', newPassword: PW }, false],
      [{ newPassword: PW }, false],
      [{ currentPassword: 'old' }, false],
      [{ currentPassword: 'old', newPassword: 'short1A' }, false],
      [{ currentPassword: 'old', newPassword: 'nouppercase1' }, false],
      [{ currentPassword: 1, newPassword: PW }, false],
      [{ currentPassword: 'old', newPassword: PW, q: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => {
      expect((await check(ChangePasswordDto, p)).props.length === 0).toBe(ok);
    });
  });

  describe('VerifyEmailDto', () => {
    it('trims and lowercases email and trims code', async () => {
      const r = await check(VerifyEmailDto, { email: '  A@B.Co ', code: ' 123456 ' });
      expect(r.props).toEqual([]);
      expect(r.obj).toMatchObject({ email: 'a@b.co', code: '123456' });
    });
    it.each([
      [{ email: 'a@b.co', code: '12345' }, 'code'],
      [{ email: 'a@b.co', code: '1234567' }, 'code'],
      [{ email: 'a@b.co', code: 'abcdef' }, 'code'],
      [{ email: 'a@b.co', code: 123456 }, 'code'],
      [{ email: 'a@b.co' }, 'code'],
      [{ code: '123456' }, 'email'],
      [{ email: 'nope', code: '123456' }, 'email'],
      [{ email: `${'a'.repeat(250)}@b.co`, code: '123456' }, 'email'],
      [{ email: 'a@b.co', code: '123456', extra: 1 }, 'extra'],
    ])('rejects %j (%s)', async (p, prop) => {
      expect((await check(VerifyEmailDto, p)).props).toContain(prop);
    });
  });

  describe('ResendVerificationDto', () => {
    it('normalises and accepts a valid email', async () => {
      const r = await check(ResendVerificationDto, { email: ' X@Y.Com ' });
      expect(r.props).toEqual([]);
      expect(r.obj.email).toBe('x@y.com');
    });
    it.each([[{}], [{ email: 'bad' }], [{ email: 5 }], [{ email: 'a@b.co', extra: 1 }]])('rejects %j', async (p) => {
      expect((await check(ResendVerificationDto, p)).props.length).toBeGreaterThan(0);
    });
  });
});
