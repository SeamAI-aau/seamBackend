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

import { WorkerNewTaskBodyDto, WorkerTransitionedTaskBodyDto, WorkerBlockerBodyDto, WorkerSummaryBodyDto, WorkerResultBodyDto } from './worker-result.dto';
import type { MeetingSummaryDto, TranscriptDto, TaskSummaryDto, MeetingWithDetailsDto } from './meeting-response.dto';

const trans = { title: 'T', description: 'D', assignee: 'Bob', confidence: 0.9, transcript_reference: 'r', priority: 'high' };

describe('meeting DTOs', () => {
  it('response interfaces are structurally usable', () => {
    const s: MeetingSummaryDto = { id: '1', title: 't', audioUrl: 'u', status: 'COMPLETED' as never, createdAt: new Date() };
    const t: TranscriptDto = { id: '1', version: 1, content: 'c', diarization: [], createdAt: new Date() };
    const k: TaskSummaryDto = { id: '1', title: 't', description: null, status: 'X', assigneeId: null, createdAt: new Date() };
    const m: MeetingWithDetailsDto = { ...s, transcripts: [t], tasks: [k] };
    expect(m.tasks).toHaveLength(1);
  });

  describe('WorkerNewTaskBodyDto', () => {
    it('accepts empty and full payload; transforms confidence', async () => {
      expect(await valid(WorkerNewTaskBodyDto, {})).toBe(true);
      const r = await check(WorkerNewTaskBodyDto, { title: 't', assigneeId: UUID, confidence: '0.5', deadline: 'tomorrow' });
      expect(r.props).toEqual([]);
      expect(r.obj.confidence).toBe(0.5);
    });
    it.each([
      [{ title: 1 }, 'title'],
      [{ assigneeId: 'x' }, 'assigneeId'],
      [{ confidence: 'abc' }, 'confidence'],
      [{ task_id: 1 }, 'task_id'],
      [{ jiraAction: 1 }, 'jiraAction'],
      [{ unknown: 1 }, 'unknown'],
    ])('rejects %j', async (p, prop) => expect((await check(WorkerNewTaskBodyDto, p)).props).toContain(prop));
  });

  describe('WorkerTransitionedTaskBodyDto', () => {
    it('accepts valid payload and transforms confidence', async () => {
      const r = await check(WorkerTransitionedTaskBodyDto, { ...trans, confidence: '1' });
      expect(r.props).toEqual([]);
      expect(r.obj.confidence).toBe(1);
    });
    it.each(['title', 'description', 'assignee', 'confidence', 'transcript_reference', 'priority'])('requires %s', async (k) => {
      const p: Record<string, unknown> = { ...trans };
      delete p[k];
      expect((await check(WorkerTransitionedTaskBodyDto, p)).props).toContain(k);
    });
    it.each(['title', 'description', 'assignee', 'transcript_reference', 'priority'])('rejects empty %s', async (k) => {
      expect((await check(WorkerTransitionedTaskBodyDto, { ...trans, [k]: '' })).props).toContain(k);
    });
    it('rejects bad assigneeId and unknown props', async () => {
      expect((await check(WorkerTransitionedTaskBodyDto, { ...trans, assigneeId: 'x', foo: 1 })).props).toEqual(expect.arrayContaining(['assigneeId', 'foo']));
    });
  });

  describe('WorkerBlockerBodyDto', () => {
    it.each([
      [{ description: 'd' }, true],
      [{ description: 'd', severity: 'high', confidence: '0.2', affected_person: 'a', blocker_id: 'b' }, true],
      [{}, false],
      [{ description: '' }, false],
      [{ description: 'd', confidence: 'x' }, false],
      [{ description: 'd', severity: 1 }, false],
      [{ description: 'd', zzz: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(WorkerBlockerBodyDto, p)).toBe(ok));
  });

  describe('WorkerSummaryBodyDto', () => {
    it.each([
      [{ summary: 's' }, true],
      [{ summary: 's', key_decisions: ['a'], meeting_sentiment: 'pos', main_topic: 't' }, true],
      [{}, false],
      [{ summary: '' }, false],
      [{ summary: 's', key_decisions: 'a' }, false],
      [{ summary: 's', key_decisions: [1] }, false],
      [{ summary: 's', zzz: 1 }, false],
    ])('%j -> valid=%s', async (p, ok) => expect(await valid(WorkerSummaryBodyDto, p)).toBe(ok));
  });

  describe('WorkerResultBodyDto', () => {
    it('accepts success with transcript and nested payloads, building nested instances', async () => {
      const r = await check(WorkerResultBodyDto, {
        status: 'success', transcript: 'hi',
        new_tasks: [{ title: 'a' }], tasks: [{ title: 'b' }],
        transitioned_tasks: [trans], blockers: [{ description: 'd' }],
        summary: { summary: 's' }, insights: ['i'], suggested_actions: ['a'],
      });
      expect(r.props).toEqual([]);
      expect(r.obj.new_tasks![0]).toBeInstanceOf(WorkerNewTaskBodyDto);
      expect(r.obj.summary).toBeInstanceOf(WorkerSummaryBodyDto);
    });
    it('failure needs no transcript; error optional string', async () => {
      expect(await valid(WorkerResultBodyDto, { status: 'failed' })).toBe(true);
      expect(await valid(WorkerResultBodyDto, { status: 'failed', error: 'boom' })).toBe(true);
      expect(await valid(WorkerResultBodyDto, { status: 'failed', error: 5 })).toBe(false);
    });
    it('success requires string transcript', async () => {
      expect((await check(WorkerResultBodyDto, { status: 'success' })).props).toContain('transcript');
      expect((await check(WorkerResultBodyDto, { status: 'success', transcript: 5 })).props).toContain('transcript');
    });
    it.each([
      [{}, 'status'],
      [{ status: 'pending' }, 'status'],
      [{ status: 'failed', new_tasks: 'x' }, 'new_tasks'],
      [{ status: 'failed', new_tasks: [{ title: 1 }] }, 'new_tasks'],
      [{ status: 'failed', tasks: [{ assigneeId: 'x' }] }, 'tasks'],
      [{ status: 'failed', transitioned_tasks: [{}] }, 'transitioned_tasks'],
      [{ status: 'failed', blockers: [{}] }, 'blockers'],
      [{ status: 'failed', summary: { }}, 'summary'],
      [{ status: 'failed', summary: 'str' }, 'summary'],
      [{ status: 'failed', insights: [1] }, 'insights'],
      [{ status: 'failed', suggested_actions: 'x' }, 'suggested_actions'],
      [{ status: 'failed', other: 1 }, 'other'],
    ])('rejects %j', async (p, prop) => expect((await check(WorkerResultBodyDto, p)).props).toContain(prop));
  });

  describe('Worker length caps and confidence bounds', () => {
    it.each([
      [WorkerNewTaskBodyDto, {}, 'title', 255],
      [WorkerNewTaskBodyDto, {}, 'description', 10000],
      [WorkerNewTaskBodyDto, {}, 'task_id', 64],
      [WorkerNewTaskBodyDto, {}, 'jiraProposalTransitionId', 64],
      [WorkerTransitionedTaskBodyDto, trans, 'title', 255],
      [WorkerTransitionedTaskBodyDto, trans, 'description', 10000],
      [WorkerTransitionedTaskBodyDto, trans, 'priority', 64],
      [WorkerBlockerBodyDto, { description: 'd' }, 'description', 10000],
      [WorkerBlockerBodyDto, { description: 'd' }, 'blocker_id', 64],
      [WorkerSummaryBodyDto, { summary: 's' }, 'summary', 10000],
      [WorkerSummaryBodyDto, { summary: 's' }, 'main_topic', 255],
    ] as const)('%p field %s max %d', async (cls, base, field, max) => {
      const c = cls as Ctor<object>;
      expect((await check(c, { ...base, [field]: 'x'.repeat(max) })).props).not.toContain(field);
      expect((await check(c, { ...base, [field]: 'x'.repeat(max + 1) })).props).toContain(field);
    });

    it('caps array string items and result-level strings', async () => {
      expect((await check(WorkerSummaryBodyDto, { summary: 's', key_decisions: ['x'.repeat(10001)] })).props).toContain('key_decisions');
      expect((await check(WorkerResultBodyDto, { status: 'success', transcript: 't', insights: ['x'.repeat(10001)] })).props).toContain('insights');
      expect((await check(WorkerResultBodyDto, { status: 'success', transcript: 't'.repeat(2000001) })).props).toContain('transcript');
      expect((await check(WorkerResultBodyDto, { status: 'failed', error: 'e'.repeat(10001) })).props).toContain('error');
    });

    it.each([
      [WorkerNewTaskBodyDto, {}],
      [WorkerTransitionedTaskBodyDto, trans],
      [WorkerBlockerBodyDto, { description: 'd' }],
    ] as const)('%p confidence must be within [0,1]', async (cls, base) => {
      const c = cls as Ctor<object>;
      for (const ok of [0, 1, '0.5']) expect((await check(c, { ...base, confidence: ok })).props).not.toContain('confidence');
      for (const bad of [-0.01, 1.01, '2', -1]) expect((await check(c, { ...base, confidence: bad })).props).toContain('confidence');
    });
  });
});
