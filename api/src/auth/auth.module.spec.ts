import { AuthModule } from './auth.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AUTH_REPOSITORY, JWT_SERVICE } from './auth.tokens';
import { JwtServiceAdapter } from './jwt.service';
import { PrismaAuthRepository } from '../prisma/repositories/prisma-auth.repository';
import { MailModule } from '../infrastracture/mail/mail.module';
import { PrismaModule } from '../prisma/prisma.module';

const meta = (k: string) => (Reflect.getMetadata(k, AuthModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('AuthModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([AuthController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([AuthService, JwtStrategy, JwtAuthGuard]));
  });
  it('maps AUTH_REPOSITORY to PrismaAuthRepository'  , () => {
    expect(find(AUTH_REPOSITORY)).toEqual({ provide: AUTH_REPOSITORY, useClass: PrismaAuthRepository });
  });
  it('maps JWT_SERVICE to JwtServiceAdapter'  , () => {
    expect(find(JWT_SERVICE)).toEqual({ provide: JWT_SERVICE, useClass: JwtServiceAdapter });
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([AuthService, AUTH_REPOSITORY, JWT_SERVICE, JwtAuthGuard]));
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([MailModule, PrismaModule]));
  });
  it('is global', () => {
    expect(Reflect.getMetadata('__module:global__', AuthModule)).toBe(true);
  });
});
