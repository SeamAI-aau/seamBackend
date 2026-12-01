import { UserModule } from './user.module';
import { UserController } from './user.controller';
import { UserService } from './user.service';
import { USER_REPOSITORY } from './user.token';
import { PrismaUserRepository } from '../prisma/repositories/prisma.user.repository';
import { CloudinaryModule } from '../infrastracture/cloudinary/cloudinary.module';

const meta = (k: string) => (Reflect.getMetadata(k, UserModule) ?? []) as any[];
const find = (t: unknown) => meta('providers').find((p) => p && p.provide === t);

describe('UserModule', () => {
  it('declares expected controllers', () => {
    expect(meta('controllers')).toEqual(expect.arrayContaining([UserController]));
  });
  it('provides expected services', () => {
    expect(meta('providers')).toEqual(expect.arrayContaining([UserService]));
  });
  it('maps USER_REPOSITORY to PrismaUserRepository'  , () => {
    expect(find(USER_REPOSITORY)).toEqual({ provide: USER_REPOSITORY, useClass: PrismaUserRepository });
  });
  it('exports expected providers', () => {
    expect(meta('exports')).toEqual(expect.arrayContaining([USER_REPOSITORY, UserService]));
  });
  it('imports required modules', () => {
    expect(meta('imports')).toEqual(expect.arrayContaining([CloudinaryModule]));
  });
});
