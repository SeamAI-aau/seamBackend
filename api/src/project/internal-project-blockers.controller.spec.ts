import 'reflect-metadata';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { InternalProjectBlockersController } from './internal-project-blockers.controller';
import { CiFailureBlockerDto } from './dto/ci-failure-blocker.dto';
import { TaskInactivityBlockerDto } from './dto/task-inactivity-blocker.dto';

const errs = async (cls: new () => object, plain: unknown) =>
  (await validate(plainToInstance(cls, plain), { whitelist: true, forbidNonWhitelisted: true })).map(
    (e) => e.property,
  );

describe('InternalProjectBlockersController', () => {
  const setup = (secret: string | null = 'shh') => {
    const config = { get: jest.fn((k: string) => (k === 'WORKER_SECRET' ? (secret ?? undefined) : undefined)) };
    const prisma = {
      project: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      transcriptBlocker: { create: jest.fn(), createMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      task: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return { ctrl: new InternalProjectBlockersController(config as never, prisma as never), prisma };
  };

  describe('secret checks', () => {
    it('rejects when not configured', async () => {
      const s = setup(null);
      await expect(s.ctrl.createCiFailureBlocker('p1', { message: 'm' }, 'shh')).rejects.toThrow(
        'Worker secret not configured',
      );
      await expect(s.ctrl.createTaskInactivityBlockers('p1', { daysInactive: 1 }, 'shh')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(s.prisma.project.findUnique).not.toHaveBeenCalled();
    });
    it.each([[undefined], ['bad'], ['']])('rejects invalid secret %p', async (h) => {
      const s = setup();
      await expect(s.ctrl.createCiFailureBlocker('p1', { message: 'm' }, h)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      await expect(s.ctrl.createCiFailureBlocker('p1', { message: 'm' }, h)).rejects.toThrow('Invalid worker secret');
      await expect(s.ctrl.createTaskInactivityBlockers('p1', { daysInactive: 1 }, h)).rejects.toThrow(
        'Invalid worker secret',
      );
      expect(s.prisma.project.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('createCiFailureBlocker', () => {
    it('404 when project missing', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue(null);
      await expect(s.ctrl.createCiFailureBlocker('p1', { message: 'm' }, 'shh')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
    it('creates a ci_failure blocker', async () => {
      const s = setup();
      await expect(s.ctrl.createCiFailureBlocker('p1', { message: 'CI red' }, 'shh')).resolves.toEqual({
        message: 'Created',
      });
      expect(s.prisma.project.findUnique).toHaveBeenCalledWith({ where: { id: 'p1' } });
      expect(s.prisma.transcriptBlocker.create).toHaveBeenCalledWith({
        data: { projectId: 'p1', meetingId: null, category: 'ci_failure', message: 'CI red' },
      });
    });
  });

  describe('createTaskInactivityBlockers', () => {
    it('404 when project missing', async () => {
      const s = setup();
      s.prisma.project.findUnique.mockResolvedValue(null);
      await expect(s.ctrl.createTaskInactivityBlockers('p1', { daysInactive: 2 }, 'shh')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
    it('returns created 0 when no stale tasks', async () => {
      const s = setup();
      await expect(s.ctrl.createTaskInactivityBlockers('p1', { daysInactive: 3 }, 'shh')).resolves.toEqual({
        created: 0,
      });
      expect(s.prisma.transcriptBlocker.createMany).not.toHaveBeenCalled();
    });
    it('queries with cutoff and creates blockers with assignee labels', async () => {
      const s = setup();
      s.prisma.task.findMany.mockResolvedValue([
        { title: 'A', assignee: { name: 'Ann', email: 'a@x' } },
        { title: 'B', assignee: { name: '', email: 'b@x' } },
        { title: 'C', assignee: null },
      ]);
      const before = Date.now();
      const r = await s.ctrl.createTaskInactivityBlockers('p1', { daysInactive: 5 }, 'shh');
      expect(r).toEqual({ created: 3 });
      const where = s.prisma.task.findMany.mock.calls[0][0].where;
      expect(where.status).toBe('SENT_TO_DEVELOPER');
      expect(where.meeting).toEqual({ projectId: 'p1' });
      const approx = before - 5 * 86400000;
      expect(Math.abs(where.updatedAt.lt.getTime() - approx)).toBeLessThan(2 * 3600000 + 5000);
      const data = s.prisma.transcriptBlocker.createMany.mock.calls[0][0].data;
      expect(data.map((d: { message: string }) => d.message)).toEqual([
        'Task "A" assigned to Ann has been inactive for 5 days.',
        'Task "B" assigned to b@x has been inactive for 5 days.',
        'Task "C" assigned to developer has been inactive for 5 days.',
      ]);
      expect(data[0]).toMatchObject({ projectId: 'p1', meetingId: null, category: 'task_inactivity' });
    });
  });

  describe('body DTOs', () => {
    it.each([
      [{ message: 'x' }, true],
      [{ message: 'x'.repeat(2000) }, true],
      [{ message: 'x'.repeat(2001) }, false],
      [{ message: '' }, false],
      [{ message: '   ' }, false],
      [{}, false],
      [{ message: 5 }, false],
      [{ message: 'x', extra: 1 }, false],
    ])('CiFailureBlockerDto %j valid=%s', async (p, ok) => {
      expect((await errs(CiFailureBlockerDto, p)).length === 0).toBe(ok);
    });

    it.each([
      [{ daysInactive: 1 }, true],
      [{ daysInactive: 365 }, true],
      [{ daysInactive: '7' }, true],
      [{ daysInactive: 0 }, false],
      [{ daysInactive: -1 }, false],
      [{ daysInactive: 366 }, false],
      [{ daysInactive: 1.5 }, false],
      [{ daysInactive: 'abc' }, false],
      [{}, false],
    ])('TaskInactivityBlockerDto %j valid=%s', async (p, ok) => {
      expect((await errs(TaskInactivityBlockerDto, p)).length === 0).toBe(ok);
    });
    it('does not recreate an identical existing inactivity blocker', async () => {
      const s = setup();
      s.prisma.task.findMany.mockResolvedValue([
        { title: 'A', assignee: { name: 'Ann', email: 'a@x' } },
        { title: 'B', assignee: { name: 'Bob', email: 'b@x' } },
        { title: 'B', assignee: { name: 'Bob', email: 'b@x' } },
      ]);
      s.prisma.transcriptBlocker.findMany.mockResolvedValue([
        { message: 'Task "A" assigned to Ann has been inactive for 5 days.' },
      ]);
      const r = await s.ctrl.createTaskInactivityBlockers('p1', { daysInactive: 5 }, 'shh');
      expect(r).toEqual({ created: 1 });
      const data = s.prisma.transcriptBlocker.createMany.mock.calls[0][0].data;
      expect(data.map((d: { message: string }) => d.message)).toEqual([
        'Task "B" assigned to Bob has been inactive for 5 days.',
      ]);
    });
    it('creates nothing when all inactivity blockers already exist', async () => {
      const s = setup();
      s.prisma.task.findMany.mockResolvedValue([{ title: 'A', assignee: null }]);
      s.prisma.transcriptBlocker.findMany.mockResolvedValue([
        { message: 'Task "A" assigned to developer has been inactive for 5 days.' },
      ]);
      await expect(
        s.ctrl.createTaskInactivityBlockers('p1', { daysInactive: 5 }, 'shh'),
      ).resolves.toEqual({ created: 0 });
      expect(s.prisma.transcriptBlocker.createMany).not.toHaveBeenCalled();
    });
  });
});
