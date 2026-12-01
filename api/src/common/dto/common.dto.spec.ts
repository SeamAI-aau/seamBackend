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

import { PaginationQueryDto, toPaginatedResult } from './pagination-query.dto';

describe('common DTOs', () => {
  describe('PaginationQueryDto', () => {
    it('applies defaults', async () => {
      const r = await check(PaginationQueryDto, {});
      expect(r.props).toEqual([]);
      expect(r.obj).toMatchObject({ page: 1, limit: 20 });
    });
    it('transforms strings to numbers', async () => {
      const r = await check(PaginationQueryDto, { page: '3', limit: '100' });
      expect(r.props).toEqual([]);
      expect(r.obj).toMatchObject({ page: 3, limit: 100 });
    });
    it.each([
      [{ page: '0' }, 'page'],
      [{ page: '-1' }, 'page'],
      [{ page: '1.5' }, 'page'],
      [{ page: 'abc' }, 'page'],
      [{ limit: '0' }, 'limit'],
      [{ limit: '101' }, 'limit'],
      [{ foo: 'bar' }, 'foo'],
    ])('rejects %j', async (p, prop) => {
      expect((await check(PaginationQueryDto, p)).props).toContain(prop);
    });
    it('accepts limit boundary 1', async () => {
      expect((await check(PaginationQueryDto, { limit: '1' })).props).toEqual([]);
    });
  });

  describe('toPaginatedResult', () => {
    it('computes totalPages', () => {
      expect(toPaginatedResult(['a'], 41, 1, 20)).toEqual({ items: ['a'], total: 41, page: 1, limit: 20, totalPages: 3 });
    });
    it('exact multiple', () => {
      expect(toPaginatedResult([], 40, 1, 20).totalPages).toBe(2);
    });
    it('returns at least 1 page when empty', () => {
      expect(toPaginatedResult([], 0, 1, 20).totalPages).toBe(1);
    });
  });
});
