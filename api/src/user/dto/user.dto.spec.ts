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

import { UpdateUserProfileDto } from './update-user-profile.dto';
import { UserResponseDto } from './user-response.dto';

describe('user DTOs', () => {
  describe('UpdateUserProfileDto', () => {
    it.each([
      [{}, true],
      [{ name: 'A', githubUsername: 'octocat' }, true],
      [{ name: 'a'.repeat(120) }, true],
      [{ name: 'a'.repeat(121) }, false],
      [{ githubUsername: 'a'.repeat(39) }, true],
      [{ githubUsername: 'a'.repeat(40) }, false],
      [{ name: 5 }, false],
      [{ githubUsername: 5 }, false],
      [{ email: 'a@b.co' }, false],
    ])('%j -> valid=%s', async (p, ok) => {
      expect((await check(UpdateUserProfileDto, p)).props.length === 0).toBe(ok);
    });
  });

  describe('UserResponseDto', () => {
    it('can be instantiated and populated', () => {
      const dto = plainToInstance(UserResponseDto, {
        id: UUID, email: 'a@b.co', name: null, role: 'DEVELOPER', hasVoiceSample: false, emailVerified: true,
      });
      expect(dto).toBeInstanceOf(UserResponseDto);
      expect(dto.name).toBeNull();
      expect(dto.projects).toBeUndefined();
    });
  });
});
