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

import { NotificationQueryDto } from './notification-query.dto';

describe('notification DTOs', () => {
  describe('NotificationQueryDto', () => {
    it('accepts empty and full payloads', async () => {
      expect(await valid(NotificationQueryDto, {})).toBe(true);
      expect(
        await valid(NotificationQueryDto, {
          unreadOnly: 'true', type: 'TASK', projectId: UUID, taskId: UUID,
          fromDate: '2024-01-01', toDate: '2024-01-02', page: '1', limit: '100',
        }),
      ).toBe(true);
    });
    it('transforms numbers', async () => {
      const r = await check(NotificationQueryDto, { page: '2', limit: '10' });
      expect(r.obj).toMatchObject({ page: 2, limit: 10 });
    });
    it.each([
      ['true', true],
      [true, true],
      ['false', false],
      [false, false],
    ])('unreadOnly %j -> %s', async (v, expected) => {
      const r = await check(NotificationQueryDto, { unreadOnly: v });
      expect(r.obj.unreadOnly).toBe(expected);
      expect(r.props).toHaveLength(0);
    });
    it.each([[''], ['yes'], ['0'], ['1'], [1], [0]])('unreadOnly %j is rejected', async (v) =>
      expect(await valid(NotificationQueryDto, { unreadOnly: v })).toBe(false));
    it.each([
      [{ projectId: 'x' }, false],
      [{ taskId: 'x' }, false],
      [{ fromDate: 'x' }, false],
      [{ toDate: 'x' }, false],
      [{ page: '0' }, false],
      [{ page: 'abc' }, false],
      [{ limit: '0' }, false],
      [{ limit: '101' }, false],
      [{ page: '1.5' }, false],
      [{ limit: '1.5' }, false],
      [{ limit: '100' }, true],
      [{ type: 'x'.repeat(64) }, true],
      [{ type: 'x'.repeat(65) }, false],
      [{ type: 5 }, false],
      [{ foo: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(NotificationQueryDto, p)).toBe(ok));
  });
});
