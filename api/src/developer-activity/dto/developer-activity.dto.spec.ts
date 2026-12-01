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

import { DeveloperActivityQueryDto, DeveloperActivityChartQueryDto } from './developer-activity-query.dto';
import { JiraActivitySyncQueryDto } from './jira-activity-sync-query.dto';

describe('developer-activity DTOs', () => {
  describe('DeveloperActivityQueryDto', () => {
    it('transforms numbers', async () => {
      expect((await check(DeveloperActivityQueryDto, { page: '2', limit: '100' })).obj).toMatchObject({ page: 2, limit: 100 });
    });
    it.each([
      [{}, true],
      [{ source: 'GITHUB', userId: UUID, fromDate: '2024-01-01', toDate: '2024-01-02', page: '1', limit: '1' }, true],
      [{ source: 'JIRA' }, true],
      [{ source: 'github' }, false],
      [{ userId: 'x' }, false],
      [{ fromDate: 'x' }, false],
      [{ toDate: 'x' }, false],
      [{ page: '0' }, false],
      [{ limit: '101' }, false],
      [{ limit: '0' }, false],
      [{ page: '1.5' }, false],
      [{ limit: '1.5' }, false],
      [{ limit: '100' }, true],
      [{ page: '1' }, true],
      [{ foo: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(DeveloperActivityQueryDto, p)).toBe(ok));
  });

  describe('DeveloperActivityChartQueryDto', () => {
    it.each([
      [{}, true],
      [{ fromDate: '2024-01-01', toDate: '2024-02-01', groupBy: 'day', userId: UUID }, true],
      [{ groupBy: 'week' }, true],
      [{ groupBy: 'month' }, false],
      [{ fromDate: 'x' }, false],
      [{ toDate: 'x' }, false],
      [{ userId: 'x' }, false],
      [{ foo: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(DeveloperActivityChartQueryDto, p)).toBe(ok));
  });

  describe('JiraActivitySyncQueryDto', () => {
    it('transforms maxIssues', async () => {
      expect((await check(JiraActivitySyncQueryDto, { maxIssues: '500' })).obj.maxIssues).toBe(500);
    });
    it.each([
      [{}, true],
      [{ fromDate: '2024-01-01', toDate: '2024-01-02', maxIssues: '1' }, true],
      [{ maxIssues: '0' }, false],
      [{ maxIssues: '501' }, false],
      [{ maxIssues: '1.5' }, false],
      [{ maxIssues: 'x' }, false],
      [{ fromDate: 'x' }, false],
      [{ toDate: 'x' }, false],
      [{ foo: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(JiraActivitySyncQueryDto, p)).toBe(ok));
  });
});
