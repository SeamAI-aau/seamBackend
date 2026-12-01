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
const valid = async (cls: Ctor<object>, p: unknown) => (await check(cls, p)).props.length === 0;

import { ActivityLogQueryDto } from './activity-log-query.dto';

describe('activity-log DTOs', () => {
  describe('ActivityLogQueryDto', () => {
    it('applies defaults and transforms', async () => {
      expect((await check(ActivityLogQueryDto, {})).obj).toMatchObject({ page: 1, limit: 50 });
      expect((await check(ActivityLogQueryDto, { page: '3', limit: '5' })).obj).toMatchObject({ page: 3, limit: 5 });
    });
    it.each([
      [{ projectId: UUID, userId: UUID, entityId: UUID, action: 'a', entityType: 'Task', fromDate: '2024-01-01', toDate: '2024-01-02' }, true],
      [{ projectId: 'x' }, false],
      [{ userId: 'x' }, false],
      [{ entityId: 'x' }, false],
      [{ action: 'a'.repeat(100) }, true],
      [{ action: 'a'.repeat(101) }, false],
      [{ entityType: 'a'.repeat(100) }, true],
      [{ entityType: 'a'.repeat(101) }, false],
      [{ action: 1 }, false],
      [{ entityType: 1 }, false],
      [{ fromDate: 'x' }, false],
      [{ toDate: 'x' }, false],
      [{ page: '0' }, false],
      [{ page: '1.5' }, false],
      [{ limit: '0' }, false],
      [{ limit: '101' }, false],
      [{ limit: '100' }, true],
      [{ foo: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(ActivityLogQueryDto, p)).toBe(ok));
  });
});
