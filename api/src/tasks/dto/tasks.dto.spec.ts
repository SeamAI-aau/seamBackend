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
import { AssignTaskDto } from './assign-task.dto';
import { CreateTaskDto } from './create-task.dto';
import { ReassignTaskDto } from './reassign-task.dto';
import { TaskFilterQueryDto } from './task-filter-query.dto';
import { TaskListQueryDto } from './task-list-query.dto';
import { UpdateJiraIssueDto } from './update-jira-issue.dto';
import { UpdateTaskDraftDto } from './update-task-draft.dto';
import { UpdateTaskOutcomeDto, TASK_OUTCOME_STATUS } from './update-task-outcome.dto';

const STATUS = Object.values(TaskStatus)[0];

describe('tasks DTOs', () => {
  describe('AssignTaskDto', () => {
    it.each([[{ assigneeId: UUID }, true], [{}, false], [{ assigneeId: 'x' }, false], [{ assigneeId: UUID, a: 1 }, false]])(
      '%j -> valid=%s',
      async (p, ok) => expect(await valid(AssignTaskDto, p)).toBe(ok),
    );
  });

  describe('CreateTaskDto', () => {
    it.each([
      [{ projectId: UUID, title: 'T' }, true],
      [{ projectId: UUID, title: 'T', description: 'd', assigneeId: UUID }, true],
      [{ projectId: UUID, title: 't'.repeat(255) }, true],
      [{ projectId: UUID, title: 't'.repeat(256) }, false],
      [{ projectId: UUID, title: '' }, false],
      [{ title: 'T' }, false],
      [{ projectId: UUID }, false],
      [{ projectId: 'x', title: 'T' }, false],
      [{ projectId: UUID, title: 'T', assigneeId: 'x' }, false],
      [{ projectId: UUID, title: 'T', description: 1 }, false],
      [{ projectId: UUID, title: 'T', z: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(CreateTaskDto, p)).toBe(ok));
  });

  describe('ReassignTaskDto', () => {
    it.each([
      [{ assigneeId: UUID }, true],
      [{ assigneeId: null }, true],
      [{ assigneeId: '' }, true],
      [{}, true],
      [{ assigneeId: 'not-uuid' }, false],
      [{ assigneeId: 5 }, false],
      [{ assigneeId: UUID, z: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(ReassignTaskDto, p)).toBe(ok));
  });

  describe.each([
    ['TaskFilterQueryDto', TaskFilterQueryDto],
    ['TaskListQueryDto', TaskListQueryDto],
  ])('%s', (_n, cls) => {
    const c = cls as Ctor<object>;
    it('defaults and transforms', async () => {
      expect((await check(c, {})).obj).toMatchObject({ page: 1, limit: 20 });
      expect((await check(c, { page: '4', limit: '100' })).obj).toMatchObject({ page: 4, limit: 100 });
    });
    it.each([
      [{ status: STATUS }, true],
      [{ status: 'NOPE' }, false],
      [{ page: '0' }, false],
      [{ page: 'x' }, false],
      [{ limit: '0' }, false],
      [{ limit: '101' }, false],
      [{ limit: '100' }, true],
      [{ q: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(c, p)).toBe(ok));
  });

  describe('TaskFilterQueryDto assigneeId', () => {
    it.each([[{ assigneeId: UUID }, true], [{ assigneeId: 'me' }, false]])('%j -> valid=%s', async (p, ok) =>
      expect(await valid(TaskFilterQueryDto, p)).toBe(ok));
  });

  describe('TaskListQueryDto ids', () => {
    it.each([
      [{ projectId: UUID, meetingId: UUID, assigneeId: 'me' }, true],
      [{ assigneeId: UUID }, true],
      [{ assigneeId: 5 }, false],
      [{ projectId: 'x' }, false],
      [{ meetingId: 'x' }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(TaskListQueryDto, p)).toBe(ok));
  });

  describe('UpdateJiraIssueDto', () => {
    it('has no class-validator decorators, so validate() always fails (forbidUnknownValues) - see report', async () => {
      const r = await check(UpdateJiraIssueDto, { summary: 's', priorityName: 'High', assigneeAccountId: null });
      expect(r.obj).toBeInstanceOf(UpdateJiraIssueDto);
      expect(r.obj.summary).toBe('s');
      expect(r.props).toHaveLength(1);
      expect(await valid(UpdateJiraIssueDto, {})).toBe(false);
    });
  });

  describe('UpdateTaskDraftDto', () => {
    it.each([
      [{}, true],
      [{ title: 'T', description: 'D' }, true],
      [{ title: 't'.repeat(255) }, true],
      [{ title: 't'.repeat(256) }, false],
      [{ title: 1 }, false],
      [{ description: 1 }, false],
      [{ x: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(UpdateTaskDraftDto, p)).toBe(ok));
  });

  describe('UpdateTaskOutcomeDto', () => {
    it.each(TASK_OUTCOME_STATUS.map((s) => [s]))('accepts status %s', async (s) =>
      expect(await valid(UpdateTaskOutcomeDto, { status: s })).toBe(true));
    it.each([
      [{}, true],
      [{ status: 'PENDING' }, false],
      [{ status: 'approved' }, false],
      [{ title: 't'.repeat(255), description: 'd', jiraTransitionId: '21' }, true],
      [{ title: 't'.repeat(256) }, false],
      [{ jiraTransitionId: 21 }, false],
      [{ description: 1 }, false],
      [{ x: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(UpdateTaskOutcomeDto, p)).toBe(ok));
  });
});
