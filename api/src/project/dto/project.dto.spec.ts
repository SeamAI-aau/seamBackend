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

import { TaskStatus } from '@prisma/client';
import { CreateProjectDto } from './create-project.dto';
import { UpdateProjectDto } from './update-project.dto';
import { AddMemberDto } from './add-member.dto';
import { AcceptInviteDto } from './accept-invite.dto';
import { DeclineInviteDto } from './decline-invite.dto';
import { BlockersFilterDto, BLOCKER_SOURCE_GITHUB, BLOCKER_SOURCE_TRANSCRIPT } from './blockers-filter.dto';
import { DashboardFilterDto } from './dashboard-filter.dto';

const STATUS = Object.values(TaskStatus)[0];

describe('project DTOs', () => {
  describe('CreateProjectDto', () => {
    it.each([
      [{ name: 'P' }, true],
      [{ name: 'a'.repeat(100), description: 'd'.repeat(500) }, true],
      [{}, false],
      [{ name: 'a'.repeat(101) }, false],
      [{ name: 'P', description: 'd'.repeat(501) }, false],
      [{ name: 1 }, false],
      [{ name: 'P', description: 1 }, false],
      [{ name: 'P', extra: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => {
      expect(await valid(CreateProjectDto, p)).toBe(ok);
    });
  });

  describe('UpdateProjectDto', () => {
    it.each([
      [{}, true],
      [{ name: 'N', description: 'D', githubRepoUrl: 'https://github.com/a/b', jiraProjectKey: 'PROJ' }, true],
      [{ name: 'a'.repeat(101) }, false],
      [{ description: 'd'.repeat(501) }, false],
      [{ jiraProjectKey: 'K'.repeat(50) }, true],
      [{ jiraProjectKey: 'K'.repeat(51) }, false],
      [{ githubRepoUrl: 5 }, false],
      [{ githubRepoUrl: 'not a url' }, false],
      [{ githubRepoUrl: 'https://example.com/a/b' }, false],
      [{ githubRepoUrl: 'https://github.com/a' }, false],
      [{ githubRepoUrl: 'https://github.com/a/b/' }, true],
      [{ githubRepoUrl: 'https://github.com/' + 'a'.repeat(300) + '/b' }, false],
      [{ name: '' }, false],
      [{ name: '   ' }, false],
      [{ foo: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => {
      expect(await valid(UpdateProjectDto, p)).toBe(ok);
    });
  });

  describe.each([
    ['AddMemberDto', AddMemberDto],
    ['AcceptInviteDto', AcceptInviteDto],
    ['DeclineInviteDto', DeclineInviteDto],
  ])('%s', (_n, cls) => {
    it.each([
      [{ email: 'a@b.co' }, true],
      [{}, false],
      [{ email: 'bad' }, false],
      [{ email: 5 }, false],
      [{ email: 'a@b.co', x: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => {
      expect(await valid(cls as Ctor<object>, p)).toBe(ok);
    });
  });

  describe('BlockersFilterDto', () => {
    it('defaults and transforms', async () => {
      const r = await check(BlockersFilterDto, {});
      expect(r.props).toEqual([]);
      expect(r.obj).toMatchObject({ page: 1, limit: 50 });
      const t = await check(BlockersFilterDto, { page: '2', limit: '200' });
      expect(t.obj).toMatchObject({ page: 2, limit: 200 });
    });
    it.each([
      [{ source: BLOCKER_SOURCE_GITHUB }, true],
      [{ source: BLOCKER_SOURCE_TRANSCRIPT }, true],
      [{ source: 'jira' }, false],
      [{ page: '0' }, false],
      [{ limit: '201' }, false],
      [{ limit: '0' }, false],
      [{ fromDate: '2024-01-01' }, true],
      [{ fromDate: '2024-01-01T10:00:00Z' }, true],
      [{ fromDate: 'yesterday' }, false],
      [{ category: 'r'.repeat(100) }, true],
      [{ category: 'r'.repeat(101) }, false],
      [{ bogus: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => {
      expect(await valid(BlockersFilterDto, p)).toBe(ok);
    });
  });

  describe('DashboardFilterDto', () => {
    it('defaults page fields to 1 and transforms numerics', async () => {
      const r = await check(DashboardFilterDto, { recentTasksLimit: '10', blockersLimit: '200' });
      expect(r.props).toEqual([]);
      expect(r.obj).toMatchObject({ recentTasksPage: 1, recentMeetingsPage: 1, blockersPage: 1, recentTasksLimit: 10, blockersLimit: 200 });
    });
    it.each([
      [{ assigneeId: UUID, status: STATUS, fromDate: '2024-01-01', toDate: '2024-02-01' }, true],
      [{ assigneeId: 'x' }, false],
      [{ status: 'NOPE' }, false],
      [{ fromDate: 'x' }, false],
      [{ toDate: 'x' }, false],
      [{ recentTasksLimit: '0' }, false],
      [{ recentTasksLimit: '101' }, false],
      [{ recentMeetingsLimit: '101' }, false],
      [{ recentMeetingsLimit: '100' }, true],
      [{ blockersLimit: '201' }, false],
      [{ recentTasksPage: '0' }, false],
      [{ recentMeetingsPage: '0' }, false],
      [{ blockersPage: '0' }, false],
      [{ blockersPage: '1.2' }, false],
      [{ nope: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => {
      expect(await valid(DashboardFilterDto, p)).toBe(ok);
    });
  });
});
