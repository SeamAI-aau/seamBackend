import { TaskStatus } from '@prisma/client';
import { PrismaTaskRepository } from './prisma-tasks-repository';
import { createMockPrisma } from '../testing/mock-prisma';

describe('PrismaTaskRepository', () => {
  const setup = () => {
    const { prisma, service } = createMockPrisma();
    return { prisma, repo: new PrismaTaskRepository(service) };
  };

  it('findById / findByIdWithProject query by id with includes', async () => {
    const { prisma, repo } = setup();
    await repo.findById('t1');
    expect(prisma.task.findUnique).toHaveBeenCalledWith({ where: { id: 't1' } });
    await repo.findByIdWithMeetingAndProject('t1');
    expect(prisma.task.findUnique).toHaveBeenLastCalledWith({
      where: { id: 't1' },
      include: { project: true, meeting: { select: { id: true, title: true } } },
    });
  });

  it('updateStatus', async () => {
    const { prisma, repo } = setup();
    await repo.updateStatus('t1', TaskStatus.SYNCED);
    expect(prisma.task.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { status: TaskStatus.SYNCED },
    });
  });

  it('markAsCreatedInJira sets key, SYNCED and clears the error', async () => {
    const { prisma, repo } = setup();
    await repo.markAsCreatedInJira('t1', 'PROJ-1');
    expect(prisma.task.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { jiraIssueKey: 'PROJ-1', status: TaskStatus.SYNCED, jiraSyncLastError: null },
    });
  });

  it('setJiraSyncLastError', async () => {
    const { prisma, repo } = setup();
    await repo.setJiraSyncLastError('t1', 'bad');
    expect(prisma.task.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { jiraSyncLastError: 'bad' },
    });
  });

  it('assign / unassign', async () => {
    const { prisma, repo } = setup();
    await repo.updateAssigneeAndStatus('t1', 'u1', TaskStatus.SYNCED);
    expect(prisma.task.update).toHaveBeenLastCalledWith({
      where: { id: 't1' },
      data: { status: TaskStatus.SYNCED, assigneeId: 'u1' },
    });
    await repo.clearAssigneeAndStatus('t1', TaskStatus.SYNCED);
    expect(prisma.task.update).toHaveBeenLastCalledWith({
      where: { id: 't1' },
      data: { status: TaskStatus.SYNCED, assigneeId: null },
    });
  });

  it('findMany builds where only from provided filters', async () => {
    const { prisma, repo } = setup();
    await repo.findMany({ projectId: 'p1', status: TaskStatus.SYNCED } as never);
    expect(prisma.task.findMany).toHaveBeenCalledWith({
      where: { projectId: 'p1', status: TaskStatus.SYNCED },
      orderBy: { createdAt: 'desc' },
    });
    await repo.findMany({} as never);
    expect(prisma.task.findMany).toHaveBeenLastCalledWith({
      where: {},
      orderBy: { createdAt: 'desc' },
    });
  });

  it('findManyWithMeetingAndAssignee applies all filters and pagination', async () => {
    const { prisma, repo } = setup();
    prisma.task.findMany.mockResolvedValue([{ id: 't1' }]);
    const rows = await repo.findManyWithMeetingAndAssignee(
      { meetingId: 'm1', projectId: 'p1', assigneeId: 'u1' } as never,
      { skip: 2, take: 3 },
    );
    expect(rows).toEqual([{ id: 't1' }]);
    const arg = prisma.task.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ meetingId: 'm1', projectId: 'p1', assigneeId: 'u1' });
    expect(arg).toMatchObject({ skip: 2, take: 3 });
    expect(arg.include.assignee).toBeDefined();
  });

  it('count and delete', async () => {
    const { prisma, repo } = setup();
    prisma.task.count.mockResolvedValue(4);
    await expect(repo.count({ projectId: 'p1' } as never)).resolves.toBe(4);
    await expect(repo.delete('t1')).resolves.toBeUndefined();
    expect(prisma.task.delete).toHaveBeenCalledWith({ where: { id: 't1' } });
  });
});
