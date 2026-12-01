import { BadRequestException, NotFoundException } from '@nestjs/common';
import { InternalProjectBlockersController } from './internal-project-blockers.controller';

describe('InternalProjectBlockersController', () => {
  const setup = (secret: string | null = 'shh') => {
    const config = { get: jest.fn((k: string) => (k === 'WORKER_SECRET' ? (secret ?? undefined) : undefined)) };
    const prisma = {
      project: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      transcriptBlocker: { create: jest.fn(), createMany: jest.fn() },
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
        BadRequestException,
      );
    });
    it.each([[undefined], ['bad'], ['']])('rejects invalid secret %p', async (h) => {
      const s = setup();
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
    it.each([[{ message: '' }], [{ message: '   ' }], [undefined as never], [{} as never]])(
      '400 for empty message %p',
      async (body) => {
        const s = setup();
        await expect(s.ctrl.createCiFailureBlocker('p1', body, 'shh')).rejects.toThrow('message is required');
        expect(s.prisma.transcriptBlocker.create).not.toHaveBeenCalled();
      },
    );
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
    it.each([[0], [-1], [1.5], ['3' as never], [undefined as never]])('400 for invalid days %p', async (d) => {
      const s = setup();
      await expect(s.ctrl.createTaskInactivityBlockers('p1', { daysInactive: d }, 'shh')).rejects.toThrow(
        'daysInactive must be a positive integer',
      );
    });
    it('400 for missing body', async () => {
      const s = setup();
      await expect(s.ctrl.createTaskInactivityBlockers('p1', undefined as never, 'shh')).rejects.toBeInstanceOf(
        BadRequestException,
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
});
